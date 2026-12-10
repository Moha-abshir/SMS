export class InvalidSalaryPaymentDayError extends Error {
  constructor() {
    super('Payment day must be a whole number from 1 to 31.');
  }
}

export function parseSalaryPaymentDay(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;

  const input = typeof value === 'string' ? value.trim() : value;
  if (input === '') return null;

  const day = typeof input === 'string' && /^\d+$/.test(input) ? Number(input) : input;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 31) {
    throw new InvalidSalaryPaymentDayError();
  }
  return day;
}
