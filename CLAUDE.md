# AventCallAI – n8n Workflows

n8n workflow exports (JSON) for an AI voice calling setup built on Vapi. Workflows are edited here as JSON, built with your IDs filled in, then re-imported into n8n. The repo is public on GitHub (`johndavecabutaje60-hue/ai-outbound-caller`), so the workflow files hold placeholders, not account IDs (see Secrets).

## Files
- `workflows/outbound_lead_qualifier.json` (export name `qnmu6GajES32L29K-Outbound_Lead_Qualifier.json`): the outbound caller agent.
- `workflows/vapi_receptionist_tools.json` (export name `ecBP0TAc1ajXyeAY-Vapi_Voice_Receptionist_Tools.json`): tools for the inbound Vapi receptionist.
- `account.config.json` (git-ignored; template `account.config.example.json`): the real value for every `YOUR_...` placeholder.
- `scripts/build.mjs`: fills the placeholders in → `dist/` (git-ignored), the files to import. `scripts/simulate.mjs`: the simulated test.
- `README.md` with its images in `docs/images/`.

## Outbound Lead Qualifier – flow
1. **On form submission** (n8n Form Trigger): Name, Phone Number, Email, Company Name, Role, Request, Company Size.
2. **Standardize Data** (Code): normalizes the phone to E.164, or sets it to `"incorrect format"`. A local number with a leading 0 gets `DEFAULT_COUNTRY_CODE` (set at the top of the code: `'63'` = Philippines; `''` rejects local numbers instead).
3. **Incorrect Phone?** (IF): true → **Log Incorrect Phone** (logs the phone exactly as typed); false → **vapi**.
4. **vapi** (HTTP POST `https://api.vapi.ai/call`): batch body with `customers[]` and `assistantOverrides.variableValues` (`lead_name`, `lead_company_name`, `lead_request`). The response's call id is at `results[0].id`.
5. **Wait** (60 s) → **Get Call Details** (GET `/call/{id}`) → **Limit** → **Ended?** (`status == "ended"`). If not ended, **Timed Out?** checks whether 20 minutes have passed since the call's `createdAt`: yes → **Log Timed Out** (Status "Timed out (last status: …)"); no → **Polling** (10 s) loops back to Get Call Details.
6. **Call Failed?** (`endedReason` contains `error`, or is `customer-did-not-answer` / `customer-busy`) → **Log Call Failed**.
7. **Voicemail?** (`endedReason == "voicemail"`) → **Log Voicemail** (Status "Call Back"); otherwise **Log Complete**, which reads `artifact.structuredOutputs[<id>].result` ("N/A" if missing). Its Status is "Complete" for normal endings (`customer-ended-call`, `assistant-ended-call`, `assistant-said-end-call-phrase`, `assistant-ended-call-after-message-spoken`, `assistant-ended-call-with-hangup-task`, `assistant-forwarded-call`) and `Ended: <endedReason>` for anything else (e.g. `silence-timed-out`, `exceeded-max-duration`, `twilio-failed-to-connect-call`).

All logging goes to one Google Sheet ("Form Submission Outbound Caller", Sheet1) with these columns, which must match exactly:
`Date, Name, Phone, Email, Company, Role, Request, Company Size, Service Interest, Motivation, Urgency, Past Experience, Budget, Intent?, Status`

Date is written in Philippine time: the workflow settings set `"timezone": "Asia/Manila"`, which overrides the n8n server's timezone (n8n's default is America/New_York).

Vapi structured output IDs used in Log Complete (placeholders; the real IDs are in `account.config.json`):
| Column | Structured output ID |
|---|---|
| Intent? | YOUR_INTENT_OUTPUT_ID |
| Past Experience | YOUR_PAST_EXPERIENCE_OUTPUT_ID |
| Budget | YOUR_BUDGET_OUTPUT_ID |
| Motivation | YOUR_MOTIVATION_OUTPUT_ID |
| Urgency | YOUR_URGENCY_OUTPUT_ID |
| Service Interest | YOUR_SERVICE_INTEREST_OUTPUT_ID |

## Conventions (keep these when editing)
- In the vapi JSON body, insert values as `{{ JSON.stringify(<value> ?? '') }}` with no surrounding quotes, never `"{{ ... }}"`, so quotes or newlines in form input can't break the request.
- Read structured outputs as `$json.artifact?.structuredOutputs?.['<id>']?.result ?? 'N/A'`, so a missing output logs "N/A" instead of failing the node.
- After the wait/poll loop, read form fields with `$('On form submission').first()`, not `.item` (avoids paired-item errors).

## Editing rules
- Keep the file valid n8n export JSON: `nodes`, `connections`, `settings`. Connections reference nodes **by name**, so renaming a node means updating `connections` and every `$('Node Name')` expression.
- Expressions are strings starting with `=`, e.g. `"={{ $json.Name }}"`.
- Wait node typeVersion 1.1 defaults `unit` to **seconds** (v1 defaulted to hours). Don't change typeVersion without setting `unit` explicitly.
- Don't change node `id`s or `webhookId`s unless needed. Changing webhookId changes the form URL.
- Validate JSON after every edit (e.g. `python -m json.tool file.json`).

## Secrets
- Exports contain credential **references** (id and name), not API keys. Never add API keys or tokens to these files.
- The repo is public. In tracked files, every value that belongs to the account is a placeholder: `YOUR_VAPI_ASSISTANT_ID`, `YOUR_VAPI_PHONE_NUMBER_ID`, the six `YOUR_..._OUTPUT_ID`s, `YOUR_LEADS_SHEET_ID`, and for the receptionist `YOUR_BOOKINGS_SHEET_ID`, `YOUR_CUSTOMERS_SHEET_ID`, `YOUR_GOOGLE_CALENDAR_ID`. The form's example phone number is a sample (`+63 917 123 4567`). The real values are only in `account.config.json`. Never write them into a tracked file, and never print them into the README, commit messages or images.
- `node scripts/build.mjs` writes `dist/` with the real values. To bring back a workflow exported from n8n: `node scripts/build.mjs --to-public <export.json> workflows/<name>.json`. It refuses exports with pinned data, or with an ID that isn't in `account.config.json` yet.
- A new account value (e.g. another sheet) gets a new `YOUR_...` key in `account.config.json` and an empty one in `account.config.example.json`.
- The pre-commit hook (`.githooks/pre-commit`, on via `git config core.hooksPath .githooks`) runs `node scripts/build.mjs --check`. It blocks a commit when a staged file holds a value from `account.config.json`, or when a workflow's assistant, phone number, structured-output, sheet or calendar ID isn't a placeholder.
- Credentials needed in n8n: Vapi API key as a Bearer Auth credential (used by both Vapi HTTP nodes), and Google Sheets OAuth2.

## Testing
Run the simulated test after every change, before importing:
`node scripts/simulate.mjs --env "..\1.N8N WORKFLOW 1\.env"` (the `.env` holds `N8N_URL` and `N8N_API_KEY` for the local n8n at localhost:5678).
- It runs the real outbound workflow on the local n8n in 13 scenarios: normal call, special characters, missing answers, voicemail, no answer, busy, provider error, silence timeout, failed to connect, max duration, a call that never ends (20-minute cap), a local number and a bad phone number.
- Vapi and Google Sheets are mocked on 127.0.0.1, so no calls are made and nothing is written to the sheet.
- The waits are shortened to 1 s, and the temporary harness workflows are deleted afterwards.
- Options: `--verbose` shows each scenario's path, the body sent to Vapi and the sheet row; `--only a,b` runs a subset; `--keep` keeps the harness workflows; `--workflow dist/outbound_lead_qualifier.json` tests the build with the real IDs (the default is the public file in `workflows/`).
- Starting n8n can take about 2 minutes the first time after a reboot.

## Deploy
Run `node scripts/build.mjs`, then import `dist/outbound_lead_qualifier.json` (not the file in `workflows/`, which has placeholders) via Workflows → Import from File, reconnect credentials, then test with the form's test URL before activating.
