import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendEvent } = vi.hoisted(() => ({ sendEvent: vi.fn() }));
vi.mock('../../../../src/integrations/metaCapi.js', () => ({ sendEvent }));

const mockMidtransService = {
  verifyWebhookSignature: vi.fn(),
};

const mockAcademyEnrollmentRepository = {
  ensureForPaidTransaction: vi.fn(),
};

const mockPrisma = {
  transaction: { findUnique: vi.fn(), findFirst: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock('../../../../src/services/shared/MidtransService.js', () => ({
  midtransService: mockMidtransService,
}));

vi.mock('../../../../src/repositories/cohorts/academyEnrollmentRepository.js', () => ({
  academyEnrollmentRepository: mockAcademyEnrollmentRepository,
}));

vi.mock('../../../../src/config/database.js', () => ({
  default: mockPrisma,
}));

vi.mock('../../../../src/config/posthog.js', () => ({
  default: { captureException: vi.fn() },
  captureEvent: vi.fn(),
}));

const { WebhookController } = await import('../../../../src/controllers/shared/webhookController.js');

function makeReply() {
  return {
    _status: 200,
    _body: null,
    status(code) {
      this._status = code;
      return this;
    },
    send(body) {
      this._body = body;
      return this;
    },
  };
}

describe('WebhookController', () => {
  let controller;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new WebhookController();
    mockMidtransService.verifyWebhookSignature.mockReturnValue(true);
    mockPrisma.transaction.findUnique.mockResolvedValue({ id: 20, status: 'pending' });
    mockAcademyEnrollmentRepository.ensureForPaidTransaction.mockResolvedValue({ id: 50 });
    sendEvent.mockResolvedValue([]);
  });

  it('creates academy enrollment when webhook settles academy payment', async () => {
    let capturedTx;
    mockPrisma.$transaction.mockImplementation(async (fn) => {
      capturedTx = {
        transaction: { update: vi.fn().mockResolvedValue({}) },
        midtransTransaction: { update: vi.fn().mockResolvedValue({}) },
        rylsPayment: { findUnique: vi.fn().mockResolvedValue(null) },
        academyEnrollment: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return fn(capturedTx);
    });

    const reply = makeReply();
    await controller.handleMidtransWebhook({
      body: {
        order_id: 'ACAD0001',
        transaction_status: 'settlement',
        transaction_id: 'mid-1',
        payment_type: 'bank_transfer',
        fraud_status: 'accept',
        status_code: '200',
      },
    }, reply);

    expect(reply._status).toBe(200);
    expect(mockAcademyEnrollmentRepository.ensureForPaidTransaction).toHaveBeenCalledWith(capturedTx, 20);
  });

  it('does not create academy enrollment when webhook marks payment expired', async () => {
    mockPrisma.$transaction.mockImplementation(async (fn) => fn({
      transaction: { update: vi.fn().mockResolvedValue({}) },
      midtransTransaction: { update: vi.fn().mockResolvedValue({}) },
      rylsPayment: { findUnique: vi.fn().mockResolvedValue(null) },
      academyEnrollment: { findFirst: vi.fn().mockResolvedValue(null) },
    }));

    const reply = makeReply();
    await controller.handleMidtransWebhook({
      body: {
        order_id: 'ACAD0002',
        transaction_status: 'expire',
        transaction_id: 'mid-2',
        payment_type: 'bank_transfer',
        status_code: '200',
      },
    }, reply);

    expect(reply._status).toBe(200);
    expect(mockAcademyEnrollmentRepository.ensureForPaidTransaction).not.toHaveBeenCalled();
  });

  it('sends a RYLS Purchase only for a newly confirmed payment', async () => {
    mockPrisma.$transaction.mockImplementation(async (fn) => fn({
      transaction: { update: vi.fn() },
      midtransTransaction: { update: vi.fn() },
      rylsPayment: { findUnique: vi.fn().mockResolvedValue(null) },
      academyEnrollment: { findFirst: vi.fn().mockResolvedValue(null) },
    }));
    const transaction = { product_type: 'Rise Young Leaders Scholarship', customer_email: 'test@example.com', amount: 10000, currency: 'IDR' };
    const request = { body: { order_id: 'RYLS-1', transaction_status: 'settlement', status_code: '200' } };
    mockPrisma.transaction.findUnique.mockResolvedValueOnce({ id: 20, status: 'pending' }).mockResolvedValueOnce(transaction);
    await controller.handleMidtransWebhook(request, makeReply());
    expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Purchase', eventId: 'ryls-purchase-RYLS-1', customData: expect.objectContaining({ value: 10000, currency: 'IDR' }) }));

    mockPrisma.transaction.findUnique.mockResolvedValueOnce({ id: 20, status: 'paid' }).mockResolvedValueOnce(transaction);
    await controller.handleMidtransWebhook(request, makeReply());
    expect(sendEvent).toHaveBeenCalledTimes(1);
  });

  it('keeps an unrecognized RYLS fraud status pending and does not send Purchase', async () => {
    const update = vi.fn();
    mockPrisma.transaction.findUnique.mockResolvedValue({ id: 20, status: 'pending', product_type: 'Rise Young Leaders Scholarship' });
    mockPrisma.$transaction.mockImplementation(async (fn) => fn({
      transaction: { update },
      midtransTransaction: { update: vi.fn() },
      rylsPayment: { findUnique: vi.fn().mockResolvedValue(null) },
      academyEnrollment: { findFirst: vi.fn().mockResolvedValue(null) },
    }));
    await controller.handleMidtransWebhook({ body: { order_id: 'RYLS-2', transaction_status: 'capture', fraud_status: 'review', status_code: '200' } }, makeReply());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'pending' }) }));
    expect(sendEvent).not.toHaveBeenCalled();
  });
});
