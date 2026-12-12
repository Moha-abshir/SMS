import { HostPinnacleService } from '../services/hostpinnacle.service.js';

const args = process.argv.slice(2);
const [mode, value, date] = args;

try {
  if (args.length === 0) {
    const { smsBalance } = await HostPinnacleService.checkConnection();
    console.log(`HostPinnacle authenticated successfully. SMS balance: ${smsBalance}.`);
  } else if (args.length === 2 && (mode === '--dry-run' || mode === '--send')) {
    const dryRun = mode === '--dry-run';
    const { transactionId } = await HostPinnacleService.send(value, 'School Management System SMS integration test.', dryRun);
    console.log(`${dryRun ? 'Dry run accepted. Phone delivery is disabled' : 'SMS accepted for delivery'}. Transaction ID: ${transactionId}.`);
  } else if (args.length === 3 && mode === '--status') {
    const statuses = await HostPinnacleService.getDeliveryStatuses(value, date);
    console.log(statuses.length ? `Delivery status: ${statuses.join(', ')}.` : 'No delivery report available for that transaction and date yet.');
  } else {
    throw new Error('Usage: test-hostpinnacle [--dry-run PHONE | --send PHONE | --status TRANSACTION_ID YYYY-MM-DD]');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'HostPinnacle check failed.');
  process.exitCode = 1;
}
