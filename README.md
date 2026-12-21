<div align="center">

<img src="docs/images/banner.png" alt="AI Outbound Caller: a lead fills in your form, an AI voice agent calls them seconds later, and the outcome lands in Google Sheets" width="100%">

<br>

![n8n](https://img.shields.io/badge/n8n-2.50-EA4B71?style=flat-square&logo=n8n&logoColor=white)
![Vapi](https://img.shields.io/badge/voice_AI-Vapi-5B5BD6?style=flat-square)
![Google Sheets](https://img.shields.io/badge/Google_Sheets-lead_log-34A853?style=flat-square&logo=googlesheets&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-≥20.12-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Tests](https://img.shields.io/badge/tests-13_simulated_scenarios-0AAC23?style=flat-square)
![Timezone](https://img.shields.io/badge/dates-Asia%2FManila-64748B?style=flat-square)

**An n8n workflow that phones every new lead seconds after they fill in your form,<br>lets a Vapi voice agent qualify them, and logs how every call went to Google Sheets.**

[How it works](#-how-it-works) · [The workflow](#-the-workflow-in-n8n) · [What's fixed](#-whats-fixed-compared-with-the-template) · [Testing](#-tested-without-a-single-real-call) · [Private IDs](#-your-ids-stay-out-of-git) · [Run it yourself](#-run-it-yourself)

</div>

---

## ✨ What it does

A lead fills in your form. Seconds later, your Vapi voice agent calls them, greets them by name and asks your qualifying questions. While the call is live, n8n keeps checking on it. When it ends, one row lands in your Google Sheet: the lead's details, six answers from the call, and a **Status** that says how it went.

| | |
|---|---|
| **Trigger** | A form hosted by n8n: Name · Phone Number · Email · Company Name · Role · Request · Company Size |
| **The call** | Your Vapi assistant, told the lead's name, company and request |
| **Answers captured** | Service Interest · Motivation · Urgency · Past Experience · Budget · Intent?, as Vapi structured outputs |
| **Output** | One row per lead in Google Sheets: 15 columns, dated in Philippine time |
| **Every outcome logged** | Complete · Call Back · Ended · Call Failed · Timed out · Incorrect Phone # |
| **Size** | One workflow, 17 nodes |
| **Tested** | 13 simulated scenarios on a real n8n, with Vapi and Google Sheets mocked |

---

## 🧭 How it works

<img src="docs/images/how-it-works.png" alt="Five steps: a lead fills in the form, n8n cleans the phone number, the Vapi agent calls, it qualifies the lead, and the result lands in the sheet with one of six statuses" width="100%">

The same flow node by node, with the names you'll see in n8n:

```mermaid
flowchart TD
    F(["📝 <b>On form submission</b>"]) --> S["🧹 <b>Standardize Data</b><br/>phone number → E.164"]
    S --> P{"Incorrect<br/>Phone?"}
    P -- yes --> LI["<b>Log Incorrect Phone</b><br/><i>Incorrect Phone #35;</i>"]
    P -- no --> V["📞 <b>vapi</b><br/>POST /call"]
    V --> W["⏳ <b>Wait</b><br/>60 s"]
    W --> G["<b>Get Call Details</b><br/>GET /call/:id"]
    G --> L["<b>Limit</b>"]
    L --> E{"Ended?"}
    E -- no --> T{"Timed Out?<br/><i>20 min since the<br/>call was created</i>"}
    T -- no --> PL["⏳ <b>Polling</b><br/>10 s"]
    PL --> G
    T -- yes --> LT["<b>Log Timed Out</b><br/><i>Timed out (last status: …)</i>"]
    E -- yes --> CF{"Call<br/>Failed?"}
    CF -- yes --> LF["<b>Log Call Failed</b><br/><i>Call Failed: reason</i>"]
    CF -- no --> VM{"Voicemail?"}
    VM -- yes --> LV["<b>Log Voicemail</b><br/><i>Call Back</i>"]
    VM -- no --> LC["<b>Log Complete</b><br/><i>Complete, or Ended: reason</i>"]

    classDef trigger fill:#EEF0FF,stroke:#5B5BD6,color:#1E1B4B
    classDef vapi fill:#F3E8FF,stroke:#8B5CF6,color:#2E1065
    classDef good fill:#E7F7EA,stroke:#0AAC23,color:#0B3D16
    classDef warning fill:#FFF6DB,stroke:#FBB315,color:#3D2E00
    classDef serious fill:#FDEEE6,stroke:#F18A59,color:#4A1E08
    classDef critical fill:#FCE8E8,stroke:#DC3C3D,color:#4A0B0B
    class F trigger
    class V,G vapi
    class LC good
    class LV warning
    class LT serious
    class LF,LI critical
```

**Every row gets exactly one Status:**

| Status | When | Written by |
|---|---|---|
| ✅ `Complete` | The call ended normally: the lead or the agent hung up, or the call was forwarded | Log Complete |
| 🟡 `Call Back` | The call reached voicemail | Log Voicemail |
| 🟠 `Ended: <reason>` | The call was cut off, e.g. `silence-timed-out`, `exceeded-max-duration` or `twilio-failed-to-connect-call`. Any answers already captured are kept | Log Complete |
| 🟠 `Timed out (last status: …)` | The call still hadn't ended 20 minutes after it was created, so n8n stopped checking | Log Timed Out |
| 🔴 `Call Failed: <reason>` | No answer, a busy line, or an error | Log Call Failed |
| 🔴 `Incorrect Phone #` | The number can't be turned into one that can be dialed. No call is placed, and the number is logged as the lead typed it | Log Incorrect Phone |

---

## 📝 The lead form

<table>
<tr>
<td width="42%" valign="top">

<img src="docs/images/lead-form.png" alt="The n8n lead form, titled Work with us!, with fields for name, phone number with country code, email, company name, role, request and company size" width="100%">

</td>
<td valign="top">

n8n hosts the form, so there's no website to build. Leads fill in seven required fields:

- **Name**, **Company Name** and **Request** go to the agent, so it greets the lead by name and already knows why they got in touch.
- **Phone Number (with country code)**. Spaces, dashes and brackets are fine, and so is a local number like `0917 123 4567`.
- **Email**, **Role** and **Company Size** (1 · 2-10 · 11-50 · 51-100 · 101+) go straight to the sheet.

Submitting starts the workflow right away. Share the form's production URL wherever your leads come from: your website, an ad or a link in your bio.

</td>
</tr>
</table>

---

## 🖼 The workflow in n8n

<img src="docs/images/workflow-canvas.png" alt="The 17-node Outbound Lead Qualifier on the n8n canvas, with the template's setup guide on the left" width="100%">

### ① Clean the number, place the call

<img src="docs/images/canvas-1-intake.png" alt="On form submission, Standardize Data, Incorrect Phone?, Log Incorrect Phone and the vapi HTTP request" width="100%">

**Standardize Data** turns whatever the lead typed into E.164, e.g. `0917 123 4567` → `+639171234567`. A number that starts with 0 gets the country code in `DEFAULT_COUNTRY_CODE`, set at the top of the node (`'63'`, the Philippines). If the number still isn't usable, **Incorrect Phone?** sends the lead to **Log Incorrect Phone** and no call is made. Otherwise **vapi** asks Vapi to place the call, passing `lead_name`, `lead_company_name` and `lead_request` as variable values for your assistant's prompt.

### ② Watch the call, log the outcome

<img src="docs/images/canvas-2-calls.png" alt="Wait, Get Call Details, Limit, Ended?, Polling, Timed Out?, Call Failed?, Voicemail? and the four log nodes" width="100%">

n8n waits 60 seconds, then asks Vapi about the call (**Get Call Details**). Until the call's status is `ended`, it asks again every 10 seconds (**Polling**), and after 20 minutes **Timed Out?** ends the loop. Once the call is over, **Call Failed?** and **Voicemail?** pick the log node. **Log Complete** reads the six answers from the call's structured outputs and writes `N/A` for any that are missing.

---

## 🛠 What's fixed compared with the template

The workflow started from [Nate Herk](https://www.youtube.com/@nateherk)'s outbound lead qualifier template. These are the problems found in it and how they're fixed. Each fix has a scenario in the simulated test that proves it.

| # | In the template | Now | Proven by |
|:-:|---|---|---|
| 1 | A quote or line break in the form broke the JSON sent to Vapi, so the call was never placed | Every value is inserted with `JSON.stringify` | `special-characters` |
| 2 | If one of the six answers was missing, Log Complete failed and the lead's row was lost | A missing answer is logged as `N/A` | `missing-outputs` |
| 3 | A call that never reported `ended` kept n8n polling with no limit | Polling stops 20 minutes after the call was created, and the row says `Timed out` | `never-ends` |
| 4 | Every ended call was logged as `Complete`, even one cut off by silence or a carrier failure | `Complete` only for normal endings; anything else is `Ended: <reason>` | `silence-timeout` · `failed-to-connect` · `max-duration` |
| 5 | A bad number was logged as "incorrect format", hiding what the lead typed | The number is logged exactly as typed | `bad-phone` |
| 6 | Local numbers like `0917 123 4567` were rejected | They're called as `+639171234567` (the country code is a setting) | `local-number` |
| 7 | A node named "Log Voicemal", a setup note pointing to a node that doesn't exist, and `.item` lookups that can fail after the wait loop | Renamed, corrected, and switched to `.first()` | `voicemail` |
| ➕ | Dates in the n8n server's timezone (New York by default) | The workflow runs on Asia/Manila time | the Date check in every scenario |

---

## 🧪 Tested without a single real call

[`scripts/simulate.mjs`](scripts/simulate.mjs) runs the real workflow on a local n8n in 13 scenarios. Only the edges are swapped out:

<img src="docs/images/test-harness.png" alt="What the test swaps: the form, the Vapi requests, the Google Sheets writes and the waits. Everything in between runs for real" width="100%">

<img src="docs/images/test-results.png" alt="Test results: 13 of 13 scenarios passed, with 0 real phone calls, 0 real sheet writes and an n8n run time of 25 seconds, above the full terminal output" width="100%">

### The rows it logged

<img src="docs/images/test-sheet-rows.png" alt="The 13 rows the workflow logged, one per scenario, with name, phone, status and four of the six answers" width="100%">

### Every run, as n8n shows it

<img src="docs/images/test-runs.png" alt="The 13 executions side by side, each with the path it took highlighted in green and the status it logged" width="100%">

<details>
<summary><b>All 13 runs at full size</b></summary>
<br>

**`completed`**: the lead answers, and the call ends normally after 3 more checks → `Complete`

<img src="docs/images/runs/completed.png" alt="Execution of the completed scenario" width="100%">

**`special-characters`**: quotes, a line break, a backslash and an emoji in the form → `Complete`

<img src="docs/images/runs/special-characters.png" alt="Execution of the special-characters scenario" width="100%">

**`missing-outputs`**: only 2 of the 6 answers captured, one of them false → `Complete`

<img src="docs/images/runs/missing-outputs.png" alt="Execution of the missing-outputs scenario" width="100%">

**`voicemail`**: the call goes to voicemail → `Call Back`

<img src="docs/images/runs/voicemail.png" alt="Execution of the voicemail scenario" width="100%">

**`no-answer`**: the lead doesn't pick up → `Call Failed: customer-did-not-answer`

<img src="docs/images/runs/no-answer.png" alt="Execution of the no-answer scenario" width="100%">

**`busy`**: the line is busy → `Call Failed: customer-busy`

<img src="docs/images/runs/busy.png" alt="Execution of the busy scenario" width="100%">

**`provider-error`**: a Vapi pipeline error mid-call → `Call Failed: pipeline-error-openai-llm-failed`

<img src="docs/images/runs/provider-error.png" alt="Execution of the provider-error scenario" width="100%">

**`silence-timeout`**: the lead goes silent and no answers are captured → `Ended: silence-timed-out`

<img src="docs/images/runs/silence-timeout.png" alt="Execution of the silence-timeout scenario" width="100%">

**`failed-to-connect`**: the carrier can't connect the call → `Ended: twilio-failed-to-connect-call`

<img src="docs/images/runs/failed-to-connect.png" alt="Execution of the failed-to-connect scenario" width="100%">

**`max-duration`**: the call hits its maximum length, and the answers are kept → `Ended: exceeded-max-duration`

<img src="docs/images/runs/max-duration.png" alt="Execution of the max-duration scenario" width="100%">

**`never-ends`**: the call never ends, so checking stops at the 20-minute cap → `Timed out (last status: in-progress)`

<img src="docs/images/runs/never-ends.png" alt="Execution of the never-ends scenario" width="100%">

**`local-number`**: `0917 555 0112` is called as `+639175550112` → `Complete`

<img src="docs/images/runs/local-number.png" alt="Execution of the local-number scenario" width="100%">

**`bad-phone`**: `12345` can't be dialed, so it's logged as typed and no call is placed → `Incorrect Phone #`

<img src="docs/images/runs/bad-phone.png" alt="Execution of the bad-phone scenario" width="100%">

</details>

### What the test leaves in n8n

By default the TEST copies are deleted when the test ends. With `--keep`, they stay in n8n with their executions, ready to inspect:

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/test-workflows.png" alt="The n8n workflow list: the Outbound Lead Qualifier, the receptionist tools and the 13 TEST harness copies" width="100%"></td>
<td width="50%" valign="top"><img src="docs/images/test-executions.png" alt="The n8n executions list: 13 successful runs, one per scenario" width="100%"></td>
</tr>
</table>

<img src="docs/images/test-execution-page.png" alt="One execution open in n8n: the completed scenario, with its path highlighted in green" width="100%">

### Run the test

```bash
cp .env.example .env     # N8N_URL (a local n8n) and N8N_API_KEY
npm test                 # all 13 scenarios, in about 25 s
npm run test:verbose     # also prints each path, the body sent to Vapi and the row logged
npm run test:dist        # build with your IDs, then test that copy
node scripts/simulate.mjs --only voicemail,bad-phone   # just these scenarios
```

The test creates the TEST copies through the n8n API and runs them all in one `n8n execute-batch`. They're never activated, carry no credentials and can only reach 127.0.0.1. The first run after a reboot can take about 2 minutes while n8n starts.

The script was written for the Windows machine it was built on, with n8n in `%LOCALAPPDATA%\n8n-runtime`. On another setup, adjust the paths in `scripts/simulate.mjs`.

---

## 🔒 Your IDs stay out of git

This repo is public, so the workflow files hold placeholders such as `YOUR_VAPI_ASSISTANT_ID` instead of real IDs. Your values go in `account.config.json`, which git ignores, and the build fills them in:

```mermaid
flowchart LR
    W["📄 <b>workflows/*.json</b><br/><i>placeholders · in git</i>"] --> B[["⚙️ npm run build"]]
    C["🔑 <b>account.config.json</b><br/><i>your IDs · git-ignored</i>"] --> B
    B --> D["📦 <b>dist/*.json</b><br/><i>ready to import · git-ignored</i>"]
    D --> N(["n8n · Import from File"])
```

- **Back to the repo:** after changing the workflow in n8n, export it and run `node scripts/build.mjs --to-public <export.json> workflows/<name>.json`. Your IDs become placeholders again. It refuses an export that still has pinned data, or an ID it doesn't know yet.
- **Safety net:** a pre-commit hook runs `node scripts/build.mjs --check`. It blocks the commit if a staged file contains one of your values, or if a workflow holds a real assistant, phone number, structured output, sheet or calendar ID. Turn it on once per clone with `git config core.hooksPath .githooks`.

| Placeholder | What goes there |
|---|---|
| `YOUR_VAPI_ASSISTANT_ID` | The Vapi assistant that makes the calls |
| `YOUR_VAPI_PHONE_NUMBER_ID` | The Vapi phone number it calls from |
| `YOUR_SERVICE_INTEREST_OUTPUT_ID`<br>`YOUR_MOTIVATION_OUTPUT_ID`<br>`YOUR_URGENCY_OUTPUT_ID`<br>`YOUR_PAST_EXPERIENCE_OUTPUT_ID`<br>`YOUR_BUDGET_OUTPUT_ID`<br>`YOUR_INTENT_OUTPUT_ID` | The IDs of the six Vapi structured outputs |
| `YOUR_LEADS_SHEET_ID` | Your Google Sheet: the part of its URL between `/d/` and `/edit` |
| `YOUR_BOOKINGS_SHEET_ID`<br>`YOUR_CUSTOMERS_SHEET_ID`<br>`YOUR_GOOGLE_CALENDAR_ID` | Only for the [receptionist tools](#-also-in-this-repo-vapi-receptionist-tools) |

---

## 🚀 Run it yourself

<details>
<summary><b>1. What you need</b></summary>

- **n8n**. Built and tested on self-hosted n8n 2.50.
- **Vapi**: an assistant, a phone number and six structured outputs (Service Interest, Motivation, Urgency, Past Experience, Budget, Intent). The setup note on the canvas links to the template's system prompt.
- **Google Sheets**: a sheet whose first row has these 15 columns, spelled exactly like this. The setup note also links to a sheet template.<br>`Date` `Name` `Phone` `Email` `Company` `Role` `Request` `Company Size` `Service Interest` `Motivation` `Urgency` `Past Experience` `Budget` `Intent?` `Status`
- **Node.js ≥ 20.12** for the build and test scripts. They need no npm packages.

</details>

<details>
<summary><b>2. Fill in your IDs and build</b></summary>

```bash
git clone https://github.com/johndavecabutaje60-hue/ai-outbound-caller.git
cd ai-outbound-caller
git config core.hooksPath .githooks                   # check every commit for your IDs
cp account.config.example.json account.config.json   # then fill in your IDs
npm run build                                         # writes dist/ with your IDs filled in
```

If you only use the outbound caller, leave the receptionist's three IDs empty. The build skips that workflow and says which IDs it's missing.

Not calling the Philippines? Change `DEFAULT_COUNTRY_CODE` at the top of the **Standardize Data** node, or set it to `''` to reject numbers without a country code. Dates are written in Asia/Manila time, which you can change in the workflow's settings.

</details>

<details>
<summary><b>3. Import, connect, go live</b></summary>

1. In n8n, go to **Workflows → Import from File** and choose `dist/outbound_lead_qualifier.json`.
2. Create two credentials and select them in the nodes:
   - your Vapi API key as **Bearer Auth**, for **vapi** and **Get Call Details**;
   - **Google Sheets OAuth2**, for the five Log nodes.
3. Open the form's **test URL**, submit yourself as a lead, and check that your phone rings and a row appears in the sheet.
4. **Publish** the workflow (called Activate in n8n 1.x) and share the form's production URL.

</details>

---

## 📞 Also in this repo: Vapi receptionist tools

[`workflows/vapi_receptionist_tools.json`](workflows/vapi_receptionist_tools.json) is the back end for an **inbound** Vapi receptionist. One webhook (`POST /webhook/vapi-receptionist-tools`) answers four tools that the assistant can call during a phone call:

| Tool | What it does |
|---|---|
| `check_availability` | Reads that day's Google Calendar events and returns the open slots within business hours |
| `book_appointment` | Makes sure the slot is still free, creates the event, and logs the booking and the customer in Google Sheets |
| `reschedule_appointment` | Finds the caller's appointment and moves it, if the new slot is free |
| `change_name` | Renames the appointment and updates the name in both sheets |

The business name, timezone, opening hours and slot length are set at the top of the **Parse Vapi Tool Call** node. This workflow isn't covered by the simulated test.

---

## 📁 Project structure

```text
.
├── workflows/
│   ├── outbound_lead_qualifier.json   # the outbound caller (17 nodes), placeholders only
│   └── vapi_receptionist_tools.json   # webhook tools for an inbound Vapi receptionist (30 nodes)
├── scripts/
│   ├── build.mjs                      # fills in your IDs → dist/  ·  --to-public  ·  --check
│   └── simulate.mjs                   # the 13-scenario simulated test
├── account.config.example.json        # copy to account.config.json (git-ignored) and add your IDs
├── .env.example                       # local n8n URL and API key, for the test only
├── .githooks/pre-commit               # blocks commits that contain one of your IDs
├── docs/images/                       # banner, illustrations and screenshots for this README
└── CLAUDE.md                          # working notes for editing the workflows with Claude Code
```

---

<div align="center">

**Built on [n8n](https://n8n.io) and [Vapi](https://vapi.ai), from [Nate Herk](https://www.youtube.com/@nateherk)'s outbound lead qualifier template.**<br>
Fixed, tested and documented with [Claude Code](https://claude.com/claude-code). The working rules are in [`CLAUDE.md`](CLAUDE.md).

</div>
