import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { DevicesController } from '../src/devices/devices.controller';
import { DevicesService } from '../src/devices/devices.service';
import { AuthGuard } from '../src/auth/auth.guard';
import { AccessTokenPayload, JwtService } from '../src/auth/jwt.service';

describe('Authenticated one-time device enrollment',()=>{
  let app:INestApplication, jwt:JwtService;
  const code='ABC-DEF-123-456', slug='qa-pairing';
  const codeHash=createHash('sha256').update(code).digest();
  const actor:AccessTokenPayload={sub:randomUUID(),tenantId:randomUUID(),membershipId:randomUUID(),role:'agent'};
  const deviceId=randomUUID();
  const payload={tenantSlug:slug,enrollmentCode:code,deviceModel:'QA Phone',manufacturer:'QA',androidVersion:'14',appVersion:'1.0.0',appBuildNumber:1,simCount:1};
  let pending=true, active=true, updates=0, scope:{tenantId?:string,userId?:string};
  const query=jest.fn(async(sql:string,params:any[])=>{
    if(sql.includes('SELECT d.id FROM devices d')){
      // Verify the service binds the real assignment identity, membership and
      // tenant, rather than relying on client IDs or the code alone.
      expect(sql).toContain('e.user_id=$4');expect(sql).toContain('e.status=\'active\'');
      expect(sql).toContain('m.id=$5');expect(sql).toContain('m.role=$6');
      expect(sql).toContain('m.status=\'active\'');expect(sql).toContain('u.status=\'active\'');
      expect(sql).toContain('t.slug=lower(trim($2))');expect(sql).toContain('d.enrollment_code_hash=$3');
      expect(sql).toContain('FOR UPDATE OF d FOR SHARE OF e,m,u,t');
      const match=active&&pending&&scope.tenantId===actor.tenantId&&scope.userId===actor.sub&&
        params[0]===actor.tenantId&&params[1].trim().toLowerCase()===slug&&Buffer.from(params[2]).equals(codeHash)&&
        params[3]===actor.sub&&params[4]===actor.membershipId&&params[5]===actor.role;
      return {rowCount:match?1:0,rows:match?[{id:deviceId}]:[]};
    }
    if(sql.includes('update devices')){
      expect(sql).toContain('and id = $10');expect(sql).toContain('enrollment_code_hash = null');
      expect(params[9]).toBe(deviceId);expect(params[8]).toEqual(codeHash);
      pending=false;updates++;
      return {rowCount:1,rows:[{id:deviceId}]};
    }
    if(sql.includes('insert into device_sync_cursors'))return {rowCount:1,rows:[]};
    throw new Error('Unexpected query');
  });
  const db={inScopedTransaction:jest.fn(async(value:typeof scope,fn:any)=>{scope=value;return fn({query});})};
  const service=new DevicesService(db as any);
  const enroll=()=>request(app.getHttpServer()).post('/v1/devices/enroll');
  const auth=(user:AccessTokenPayload)=>({Authorization:'Bearer '+jwt.signAccess(user),'X-Tenant-Id':user.tenantId});

  beforeAll(async()=>{
    const old=process.env.JWT_SECRET;
    try{process.env.JWT_SECRET='synthetic-device-pairing-test-only';jwt=new JwtService();}
    finally{if(old===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=old;}
    @Module({controllers:[DevicesController],providers:[{provide:DevicesService,useValue:service},{provide:JwtService,useValue:jwt},{provide:APP_GUARD,useClass:AuthGuard}]})
    class PairingContractModule{}
    app=await NestFactory.create(PairingContractModule,{logger:false});
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
    await app.init();
  });
  beforeEach(()=>{jest.clearAllMocks();pending=true;active=true;updates=0;});
  afterAll(async()=>{await app?.close();});

  it('rejects missing access JWT, refresh JWT, tenant header mismatch and asserted user ID without querying code',async()=>{
    await enroll().send(payload).expect(401);
    const refresh=jwt.signRefresh({sub:actor.sub,tenantId:actor.tenantId,membershipId:actor.membershipId,jti:randomUUID(),familyId:randomUUID()});
    await enroll().set('Authorization','Bearer '+refresh).send(payload).expect(401);
    await enroll().set(auth(actor)).set('X-Tenant-Id',randomUUID()).send(payload).expect(403);
    await enroll().set(auth(actor)).send({...payload,employeeUserId:actor.sub}).expect(400);
    expect(db.inScopedTransaction).not.toHaveBeenCalled();
  });

  it('refuses same-tenant owner, other employee, other tenant, stale membership and wrong workspace without consuming a valid code',async()=>{
    for(const user of [
      {...actor,sub:randomUUID(),membershipId:randomUUID(),role:'owner'},
      {...actor,sub:randomUUID(),membershipId:randomUUID()},
      {...actor,tenantId:randomUUID(),membershipId:randomUUID()},
      {...actor,membershipId:randomUUID()},
      {...actor,role:'manager'},
    ]){
      const denied=await enroll().set(auth(user)).send(payload).expect(401);
      expect(denied.body.code).toBe('INVALID_ENROLLMENT_CODE');
    }
    await enroll().set(auth(actor)).send({...payload,tenantSlug:'other-workspace'}).expect(401);
    active=false;
    await enroll().set(auth(actor)).send(payload).expect(401);
    expect(updates).toBe(0);expect(pending).toBe(true);
  });

  it('allows only the assigned authenticated employee to redeem once and returns the same contract',async()=>{
    const result=await enroll().set(auth(actor)).send({...payload,tenantSlug:' QA-Pairing '}).expect(200);
    expect(result.body).toMatchObject({tenantId:actor.tenantId,deviceId,enrolledAt:expect.any(String),deviceToken:expect.any(String)});
    expect(result.body.deviceToken.length).toBeGreaterThan(32);
    expect(query.mock.calls.find(([sql])=>sql.includes('update devices'))?.[1][1]).toEqual(createHash('sha256').update(result.body.deviceToken).digest());
    await enroll().set(auth(actor)).send(payload).expect(401);
    expect(updates).toBe(1);
  });
});
