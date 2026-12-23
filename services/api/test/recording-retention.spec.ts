import { SchedulerService } from '../src/queue/scheduler.service';

describe('Destructive recording retention is opt-in', () => {
  const originalEnabled = process.env.RECORDING_RETENTION_ENABLED;
  const originalDays = process.env.RECORDING_RETENTION_DAYS;
  const workerTenantIds = jest.fn().mockResolvedValue([]);
  const inTenantTransaction = jest.fn();
  const deleteFile = jest.fn();

  const scheduler = new SchedulerService({} as any, {} as any,
    { workerTenantIds, inTenantTransaction } as any, { deleteFile } as any);
  const cleanup = () => (scheduler as any).runRecordingCleanup();

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.RECORDING_RETENTION_ENABLED;
    delete process.env.RECORDING_RETENTION_DAYS;
  });
  afterAll(() => {
    if (originalEnabled === undefined) delete process.env.RECORDING_RETENTION_ENABLED;
    else process.env.RECORDING_RETENTION_ENABLED = originalEnabled;
    if (originalDays === undefined) delete process.env.RECORDING_RETENTION_DAYS;
    else process.env.RECORDING_RETENTION_DAYS = originalDays;
  });

  it('does not enumerate tenants or delete a file without explicit opt-in', async () => {
    process.env.RECORDING_RETENTION_DAYS = '90';
    await cleanup();
    process.env.RECORDING_RETENTION_ENABLED = 'false';
    await cleanup();
    expect(workerTenantIds).not.toHaveBeenCalled();
    expect(inTenantTransaction).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it.each(['', '0', '-1', 'NaN', '90days', '1.5', '99999999999'])('fails closed on invalid duration %p', async value => {
    process.env.RECORDING_RETENTION_ENABLED = 'true';
    process.env.RECORDING_RETENTION_DAYS = value;
    await cleanup();
    expect(workerTenantIds).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('allows the scoped scheduler to run only with an explicit valid policy', async () => {
    process.env.RECORDING_RETENTION_ENABLED = 'true';
    process.env.RECORDING_RETENTION_DAYS = '90';
    await cleanup();
    expect(workerTenantIds).toHaveBeenCalledTimes(1);
    expect(deleteFile).not.toHaveBeenCalled();
  });
});
