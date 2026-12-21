# AventCallAI – n8n Workflows

n8n workflow exports (JSON) for an AI voice calling setup built on Vapi. Workflows are edited here as JSON, then re-imported into n8n.

## Files
- `outbound_lead_qualifier.json` (export name `qnmu6GajES32L29K-Outbound_Lead_Qualifier.json`): the outbound caller agent.
- `vapi_receptionist_tools.json` (export name `ecBP0TAc1ajXyeAY-Vapi_Voice_Receptionist_Tools.json`): tools for the inbound Vapi receptionist.

## Outbound Lead Qualifier – flow
1. **On form submission** (n8n Form Trigger): Name, Phone Number, Email, Company Name, Role, Request, Company Size.
2. **Standardize Data** (Code): normalizes the phone to E.164, or sets it to `"incorrect format"`.
3. **Incorrect Phone?** (IF): true → **Log Incorrect Phone**; false → **vapi**.
4. **vapi** (HTTP POST `https://api.vapi.ai/call`): batch body with `customers[]` and `assistantOverrides.variableValues` (`lead_name`, `lead_company_name`, `lead_request`). The response's call id is at `results[0].id`.
5. **Wait** (60 s) → **Get Call Details** (GET `/call/{id}`) → **Limit** → **Ended?** (`status == "ended"`). If not ended, **Polling** (10 s) loops back to Get Call Details.
6. **Call Failed?** (`endedReason` contains `error`, or is `customer-did-not-answer` / `customer-busy`) → **Log Call Failed**.
7. **Voicemail?** (`endedReason == "voicemail"`) → **Log Voicemal** (Status "Call Back"); otherwise **Log Complete**, which reads `artifact.structuredOutputs[<id>].result`.

All logging goes to one Google Sheet ("Form Submission Outbound Caller", Sheet1) with these columns, which must match exactly:
`Date, Name, Phone, Email, Company, Role, Request, Company Size, Service Interest, Motivation, Urgency, Past Experience, Budget, Intent?, Status`

Vapi structured output IDs used in Log Complete:
| Column | Structured output ID |
|---|---|
| Intent? | YOUR_INTENT_OUTPUT_ID |
| Past Experience | YOUR_PAST_EXPERIENCE_OUTPUT_ID |
| Budget | YOUR_BUDGET_OUTPUT_ID |
| Motivation | YOUR_MOTIVATION_OUTPUT_ID |
| Urgency | YOUR_URGENCY_OUTPUT_ID |
| Service Interest | YOUR_SERVICE_INTEREST_OUTPUT_ID |

## Known issues (to fix)
1. The vapi JSON body interpolates `Name` / `Company Name` / `Request` unescaped, so quotes or newlines break the request. Use `{{ JSON.stringify(...) }}`.
2. Log Complete throws if a structured output is missing. Use `?.result ?? 'N/A'`.
3. The polling loop has no max attempts. Add a cap of about 15–20 min and log "Timed out".
4. Other `endedReason` values (silence-timed-out, failed-to-connect, etc.) fall through to "Complete". Log the real reason instead.
5. Log Incorrect Phone writes `"incorrect format"` instead of the raw input. Use `$('On form submission').first().json['Phone Number']`.
6. Local numbers without a country code (leading 0) are rejected. Optionally assume a default country code.
7. Cleanup: the sticky note calls the node "Call Lead" but it is named `vapi`; "Log Voicemal" is a typo; prefer `$('On form submission').first()` over `.item` after the wait loop (paired-item errors).

## Editing rules
- Keep the file valid n8n export JSON: `nodes`, `connections`, `settings`. Connections reference nodes **by name**, so renaming a node means updating `connections` and every `$('Node Name')` expression.
- Expressions are strings starting with `=`, e.g. `"={{ $json.Name }}"`.
- Wait node typeVersion 1.1 defaults `unit` to **seconds** (v1 defaulted to hours). Don't change typeVersion without setting `unit` explicitly.
- Don't change node `id`s or `webhookId`s unless needed. Changing webhookId changes the form URL.
- Validate JSON after every edit (e.g. `python -m json.tool file.json`).

## Secrets
- Exports contain credential **references** (id and name), not API keys. Never add API keys or tokens to these files.
- Assistant ID, phone number ID and Google Sheet ID are in the JSON. Keep the repo private.
- Credentials needed in n8n: Vapi API key as a Bearer Auth credential (used by both Vapi HTTP nodes), and Google Sheets OAuth2.

## Deploy
Import into n8n via Workflows → Import from File (or paste the JSON), reconnect credentials, then test with the form's test URL before activating.
