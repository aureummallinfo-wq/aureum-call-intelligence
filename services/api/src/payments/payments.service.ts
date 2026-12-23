import { Injectable, Logger, BadRequestException } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { EmailService } from '../email/email.service';

export interface CreateCheckoutOptions {
  tenantId: string;
  userId: string;
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  successUrl: string;
  cancelUrl: string;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private stripe: any;

  constructor(
    private readonly database: DatabaseService,
    private readonly email: EmailService,
  ) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (key && !key.includes('...')) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.stripe = require('stripe')(key);
    }
  }

  async createCheckoutSession(options: CreateCheckoutOptions) {
    if (!this.stripe) throw new BadRequestException('Payment gateway not configured');

    if (options.billingCycle !== 'monthly' && options.billingCycle !== 'yearly') throw new BadRequestException('Invalid billing cycle');
    const { plan, email } = await this.database.inTenantTransaction(options.tenantId, async client => {
      const planResult = await client.query(
        `SELECT id, name FROM plans WHERE lower(name) = lower($1) AND status = 'active'`, [options.planName],
      );
      if (!planResult.rowCount) throw new BadRequestException('Plan not found');
      const member = await client.query(
        `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.role IN ('owner', 'admin') AND m.status = 'active'`,
        [options.tenantId, options.userId],
      );
      if (!member.rowCount) throw new BadRequestException('Active billing administrator membership required');
      const subscription = await client.query(
        `SELECT id FROM subscriptions WHERE tenant_id = $1 AND stripe_subscription_id IS NOT NULL
         AND status IN ('active', 'trialing', 'past_due')`, [options.tenantId],
      );
      if (subscription.rowCount) throw new BadRequestException('Manage your existing payment subscription through the payment portal');
      return { plan: planResult.rows[0], email: member.rows[0].email };
    });

    const priceId = this.getPriceId(plan.name, options.billingCycle);
    if (!priceId) throw new BadRequestException('No price configured for this plan');

    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: email,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: options.successUrl,
      cancel_url: options.cancelUrl,
      metadata: {
        tenantId: options.tenantId,
        planName: plan.name,
        billingCycle: options.billingCycle,
      },
    });

    return { checkoutUrl: session.url, sessionId: session.id };
  }

  async handleWebhook(payload: Buffer, signature: string) {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!this.stripe || !webhookSecret || webhookSecret.includes('...')) throw new BadRequestException('Payment webhook not configured');
    if (!payload || !signature) throw new BadRequestException('Missing webhook signature or payload');

    let event: any;
    try {
      event = this.stripe.webhooks.constructEvent(payload, signature, webhookSecret);
    } catch (err) {
      this.logger.error('Webhook signature verification failed', (err as Error).message);
      throw new BadRequestException('Invalid webhook signature');
    }

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await this.handleCheckoutComplete(event.data.object);
        break;
      case 'invoice.paid':
        await this.handleInvoicePaid(event.data.object);
        break;
      case 'customer.subscription.deleted':
        await this.handleSubscriptionCanceled(event.data.object);
        break;
    }
  }

  private async handleCheckoutComplete(session: any) {
    const { tenantId, planName, billingCycle } = session.metadata ?? {};
    if (!tenantId || !planName || !['monthly', 'yearly'].includes(billingCycle)) return;
    if (session.mode !== 'subscription' || !['paid', 'no_payment_required'].includes(session.payment_status)) return;
    const subscriptionId = stripeId(session.subscription);
    const customerId = stripeId(session.customer);
    if (!subscriptionId || !customerId) return;
    await this.database.inTenantTransaction(tenantId, async client => {
      const plan = await client.query(`SELECT id FROM plans WHERE name = $1 AND status = 'active'`, [planName]);
      if (!plan.rowCount) throw new BadRequestException('Invalid payment plan');
      await client.query(
        `INSERT INTO subscriptions (tenant_id, plan_id, billing_cycle, status, stripe_subscription_id, stripe_customer_id, current_period_end)
         VALUES ($1, $2, $3, 'active', $4, $5, now() + CASE WHEN $3 = 'yearly' THEN interval '1 year' ELSE interval '1 month' END)
         ON CONFLICT (tenant_id) DO UPDATE SET
           plan_id = EXCLUDED.plan_id, billing_cycle = EXCLUDED.billing_cycle, status = 'active',
           stripe_subscription_id = EXCLUDED.stripe_subscription_id, stripe_customer_id = EXCLUDED.stripe_customer_id,
           current_period_start = now(), current_period_end = EXCLUDED.current_period_end,
           cancelled_at = NULL, updated_at = now()
         WHERE subscriptions.stripe_subscription_id IS DISTINCT FROM EXCLUDED.stripe_subscription_id`,
        [tenantId, plan.rows[0].id, billingCycle, subscriptionId, customerId],
      );
    });
    this.logger.log(`Tenant ${tenantId} subscribed to ${planName}`);
  }

  private async handleInvoicePaid(invoice: any) {
    const subId = stripeId(invoice.subscription ?? invoice.parent?.subscription_details?.subscription);
    if (!subId) return;

    const tenantId = await this.resolveStripeTenant(subId);
    if (!tenantId || typeof invoice.id !== 'string' || !Number.isSafeInteger(invoice.amount_paid) ||
        invoice.amount_paid < 0 || typeof invoice.currency !== 'string') return;
    const result = await this.database.inTenantTransaction(tenantId, async client => {
      const owner = await client.query(
        `SELECT p.name AS plan_name, u.email FROM subscriptions s JOIN plans p ON p.id = s.plan_id
         JOIN memberships m ON m.tenant_id = s.tenant_id AND m.role = 'owner' AND m.status = 'active'
         JOIN users u ON u.id = m.user_id
         WHERE s.tenant_id = $1 AND s.stripe_subscription_id = $2 LIMIT 1`, [tenantId, subId],
      );
      if (!owner.rowCount) return null;
      const { plan_name } = owner.rows[0];
      const periodEnd = Math.max(0, ...[invoice.period_end, ...(invoice.lines?.data ?? []).map((line: any) => line.period?.end)]
        .filter((value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)));
      if (periodEnd > 0) {
        await client.query(
          `UPDATE subscriptions SET current_period_end = greatest(current_period_end, to_timestamp($3)),
           status = 'active', updated_at = now() WHERE tenant_id = $1 AND stripe_subscription_id = $2 AND status <> 'cancelled'`,
          [tenantId, subId, periodEnd],
        );
      }
      const recorded = await client.query(
        `INSERT INTO payment_history (tenant_id, stripe_invoice_id, amount_cents, currency, status, plan_name)
         VALUES ($1, $2, $3, $4, 'paid', $5)
         ON CONFLICT (tenant_id, stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL DO NOTHING RETURNING id`,
        [tenantId, invoice.id, invoice.amount_paid, invoice.currency.toUpperCase(), plan_name],
      );
      return recorded.rowCount ? owner.rows[0] : null;
    });
    if (!result) return;
    const { email, plan_name } = result;
    const amount = (invoice.amount_paid / 100).toFixed(2);
    this.email.sendBillingReceipt(email, plan_name, amount, invoice.currency.toUpperCase()).catch(() => {});
  }

  private async handleSubscriptionCanceled(subscription: any) {
    const subId = stripeId(subscription);
    if (!subId) return;
    const tenantId = await this.resolveStripeTenant(subId);
    if (!tenantId) return;
    await this.database.inTenantTransaction(tenantId, async client => {
      await client.query(
        `UPDATE subscriptions SET status = 'cancelled', cancelled_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND stripe_subscription_id = $2`, [tenantId, subId],
      );
    });
  }

  private async resolveStripeTenant(subscriptionId: string): Promise<string | null> {
    const result = await this.database.query(`SELECT public.billing_stripe_tenant($1) AS tenant_id`, [subscriptionId]);
    return result.rows[0]?.tenant_id ?? null;
  }

  async getCustomerPortalUrl(tenantId: string, userId: string, returnUrl: string): Promise<string> {
    if (!this.stripe) throw new BadRequestException('Payment gateway not configured');

    const result = await this.database.inTenantTransaction(tenantId, client => client.query(
      `SELECT s.stripe_customer_id FROM subscriptions s JOIN memberships m ON m.tenant_id = s.tenant_id
       WHERE s.tenant_id = $1 AND m.user_id = $2 AND m.role IN ('owner', 'admin') AND m.status = 'active'`, [tenantId, userId],
    ));
    if (result.rowCount === 0 || !result.rows[0].stripe_customer_id) {
      throw new BadRequestException('No active subscription');
    }

    const session = await this.stripe.billingPortal.sessions.create({
      customer: result.rows[0].stripe_customer_id,
      return_url: returnUrl,
    });
    return session.url;
  }

  private getPriceId(planName: string, cycle: string): string | null {
    const prices: Record<string, Record<string, string>> = {
      starter: {
        monthly: process.env.STRIPE_PRICE_STARTER_MONTHLY || '',
        yearly: process.env.STRIPE_PRICE_STARTER_YEARLY || '',
      },
      professional: {
        monthly: process.env.STRIPE_PRICE_PRO_MONTHLY || '',
        yearly: process.env.STRIPE_PRICE_PRO_YEARLY || '',
      },
      enterprise: {
        monthly: process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY || '',
        yearly: process.env.STRIPE_PRICE_ENTERPRISE_YEARLY || '',
      },
    };
    const price = prices[planName.toLowerCase()]?.[cycle];
    return price && !price.includes('...') ? price : null;
  }
}

function stripeId(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') return value.id;
  return null;
}
