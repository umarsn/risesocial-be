import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), updateMany: vi.fn() }));
vi.mock('../../../../src/config/database.js', () => ({ default: { $transaction: mocks.transaction } }));
const { RylsRegistrationRepository } = await import('../../../../src/repositories/user/rylsRegistrationRepository.js');

describe('RYLS payment linking', () => {
  const step1 = { fullName: 'Test', email: 'test@example.com', dateOfBirth: '2000-01-01' };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(fn => fn({
      rylsRegistration: { create: vi.fn().mockResolvedValue({ id: 5 }) },
      rylsFullyFundedSubmission: { create: vi.fn().mockResolvedValue({ id: 6 }) },
      rylsSelfFundedSubmission: { create: vi.fn().mockResolvedValue({ id: 7 }) },
      rylsPayment: { updateMany: mocks.updateMany },
    }));
  });

  for (const method of ['createFullyFundedFlow', 'createSelfFundedFlow']) {
    it(`${method} only links an unused payment`, async () => {
      const repo = new RylsRegistrationRepository();
      const input = { step1, paymentId: 10, headshotFileId: 2 };
      mocks.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      await expect(repo[method](input)).resolves.toBeDefined();
      expect(mocks.updateMany).toHaveBeenCalledWith({ where: { id: 10, registration_id: null }, data: { registration_id: 5 } });
      await expect(repo[method](input)).rejects.toThrow('Invalid or already used payment');
    });
  }
});
