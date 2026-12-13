# HostPinnacle SMS setup and testing

HostPinnacle handles attendance alerts and parent messages from the Headteacher and Secretary. Configure the variables on the Railway **backend API service** in the environment you want to test. For local development, use `apps/api/.env`.

| Variable | Purpose |
| --- | --- |
| `HOSTPINNACLE_API_KEY` | HostPinnacle account API key. Store it as a sealed Railway variable for deployed environments. |
| `HOSTPINNACLE_SENDER_ID` | An approved sender name on that account. Leave it blank while testing authentication only. Set it to the approved school name or a demo sender authorized by HostPinnacle before testing sends. |

Apply Railway variable changes to the API deployment. Remove the previous SMS provider variables after the updated backend is deployed and the connection check passes. [Railway variables](https://docs.railway.com/variables)

## Check the API key before registering a Sender ID

After deploying the updated backend, open a shell in the Railway API service and run the workspace command from the deployment root. [Railway SSH](https://docs.railway.com/cli/ssh)

```bash
railway ssh --environment <environment> --service <api-service>
npm --workspace=@school/api run sms:check
```

For a local check, build the backend first with `npm --workspace=@school/api run build`, then run `npm --workspace=@school/api run sms:check` from the repository root.

The check contacts HostPinnacle's account-status endpoint. It prints the SMS balance on success and exits with an error on failure. It requires only the API key and sends zero SMS. [HostPinnacle account status](https://smsportal.hostpinnacle.co.ke/docs/api/?action=read-account-status&apiType=rest&codeType=sample)

## Confirm sending and delivery

Once you have an approved Sender ID, run these from the same shell. Replace the placeholders with a Kenyan mobile number you control, the transaction ID printed by the live send, and the date of that send.

```bash
npm --workspace=@school/api run sms:check -- --dry-run <your-phone>
npm --workspace=@school/api run sms:check -- --send <your-phone>
npm --workspace=@school/api run sms:check -- --status <transaction-id> <YYYY-MM-DD>
```

- `--dry-run` submits with `testMessage=true` and sends zero SMS. The send endpoint requires a Sender ID. [HostPinnacle send API](https://smsportal.hostpinnacle.co.ke/docs/api/?action=send-sms-batch&apiType=rest&codeType=sample)
- `--send` requests delivery of one real SMS and prints the transaction ID if HostPinnacle accepts it. Confirm the Sender ID displayed on the receiving phone.
- `--status` checks the delivery report. Look for `DELIVERED`. If the report is still pending, repeat the status check. Checking again does not send another SMS. [HostPinnacle transaction status](https://smsportal.hostpinnacle.co.ke/docs/api/?action=check-mis-by-transaction-id&apiType=rest&codeType=sample)

Attendance shows **SMS Submitted** when HostPinnacle accepts the alert. The command above checks actual delivery for the test message.

## Parent messages and exam results

The parent message composer allows one SMS segment. Its counter accounts for the encoding and any characters that take two units. A single segment carries up to 160 GSM-7 units or 70 Unicode units. Longer messages use smaller segments because each segment carries a joining header. [SMS technical standard](https://www.etsi.org/deliver/etsi_ts/123000_123099/123040/17.03.00_60/ts_123040v170300p.pdf#page=78)

After an exam is concluded, the Headteacher can select **Send results to guardians** on **Schoolwide Performance**. One background queue per exam uses the exam roster and processes grades in school order. It tries to fit each result in one segment, then verifies the message costs no more than two credits with HostPinnacle before sending. Skipped or unconfirmed entries appear in the progress panel for review. [HostPinnacle SMS length and cost](https://smsportal.hostpinnacle.co.ke/docs/api/?action=get-sms-length-cost&apiType=rest&codeType=sample)
