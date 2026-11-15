# Publishing the AgentSky extension to the Chrome Web Store

When an agent asks for a person's Chrome tab, the extension must be installed. Until the
store serves it, setup asks the person to turn on Developer mode and load a folder. Once
it does, setup opens the store page and the person clicks **Add to Chrome**.

Enterprise install (`ExtensionInstallForcelist`) needs a managed Chrome and an
external-extension file still needs a store item, so neither replaces the listing.

## What only the account owner can do

Submit in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole)
with the account that should own the listing: register once if the account has never
published (Google charges a one-time fee), choose **New item**, upload the package,
fill in the fields below and choose **Submit for review**.

## Store identity

The store item is `epkjcadcagongjijiijloekjaakegmnh`, owned by the
`support@tycoon.us` publisher. `STORE_EXTENSION_ID` in `src/main/chrome-tab.js`
registers this id beside the pinned folder-install id in the native host.
The first upload is a draft; an assigned id does not mean approval or publication.
Setup keeps offering the folder until Chrome's update service serves the item,
so the switch to the store needs no further release when review passes.

Publish a later version of the extension by raising `version` in
`chrome-extension/manifest.json`, packaging again and uploading to the same item. The
app keeps its own copy for folder installs, so an update to the store does not change
them.

## The package

```bash
npm run package:chrome-extension
```

This writes `dist/AgentSky-Chrome-Extension-<version>.zip` without the manifest `key`,
which the store refuses. The store assigns its own id at the first upload.

## Listing

| Field | Value |
| --- | --- |
| Name | AgentSky |
| Summary | Share a Chrome tab with AgentSky agents and continue its task in the cloud. |
| Category | Productivity › Workflow & planning |
| Language | English |
| Icon | `chrome-extension/icon128.png` (in the package) |
| Screenshots | At least one, 1280×800 |
| Homepage | https://agentsky.dev |
| Support | https://agentsky.dev/help/use-this-chrome-tab |
| Privacy policy | https://agentsky.dev/privacy |

Description:

> AgentSky for Mac can lend one Chrome tab to an agent you are working with, so the
> agent can act on a page where you are already signed in.
>
> - You approve each request, with the agent's reason shown. The agent can use the tab in front and popups it opens, never unrelated tabs.
> - The app asks before the agent acts on each site.
> - Only the authorized site's sign-in can follow its chat to the cloud. Google account cookies and the whole Chrome profile stay in Chrome. Browser tools never return cookies.
> - Chrome shows its debugging bar while a tab is lent. Cancel ends it at once.
>
> Optional Computer History is a feature of AgentSky for Mac. In Chrome it records nothing until you click the
> extension and allow access to websites. It then records your activity in the active tab on sites your settings
> allow. It skips incognito windows and password and payment fields. You can turn it off or delete it at any time.
>
> Requires AgentSky for Mac.

## Privacy practices

Single purpose:

> Connects a Chrome tab the person chooses to AgentSky for Mac, so an agent can act
> in that tab and, if the person grants Chrome's site access, so the app can record
> activity in allowed tabs.

| Permission | Justification |
| --- | --- |
| `debugger` | Drives the one tab the person lends: reads the page, clicks, types and scrolls through DevTools commands. Privately captures only the authorized site's cookies and localStorage for its bound chat. Attached only while lent, with Chrome's debugging bar showing. |
| `tabs` | Finds the tab in front to lend, and follows its address and title so the app can ask before the agent acts on a new site. |
| `nativeMessaging` | Talks to AgentSky for Mac on the same computer. The extension has no server of its own. |
| `alarms` | Reconnects to the app every 30 seconds while it is not running. |
| `scripting` (optional) | Asked for only when the person clicks the extension with Computer History on, to observe activity in allowed tabs. |
| Host access `http://*/*`, `https://*/*` (optional) | Asked for with `scripting`. Computer History runs only on sites the person's rules allow. |

Remote code: **No**. Everything the extension runs is in its package.

Data use, for the dashboard's disclosure form:

- **Website content** and **web history**: the address, title, page content and
  screenshots an agent reads in a lent tab. With Computer History's site access granted,
  also the text shown and the address and title of allowed tabs.
- **Authentication information**: only the authorized target site’s cookies and localStorage,
  sent privately through the Mac app to your encrypted saved browser and restored in the bound
  session. They are not returned to the model. Google account cookies and the full Chrome profile
  are not exported.
- **User activity**: with that access granted, clicks, typed and selected text and
  keyboard shortcuts in allowed tabs. Password, payment and sensitive fields are skipped.
- It goes to AgentSky for Mac on this computer. A lent tab's data goes on to the agent's
  session and its model provider. Computer History goes to the person's private AgentSky
  cloud and, unless AI summaries are off, through our model gateway to a model provider.
- Computer History is on by default in the Mac app, after a first-launch notice with Turn
  off, but in Chrome it collects nothing until the person grants site access there.
- Not sold, not used for advertising or credit decisions, not used for anything
  unrelated to the single purpose.

Check these before submitting; the owner certifies them to Google.

## Review risks

- `debugger` draws scrutiny, and review can take longer than for an ordinary extension.
- Tab lending and Computer History are two behaviours under one single purpose. If
  review objects, moving Computer History into its own item is the fallback.
- Google compares this form with the privacy policy, whose section 2A covers the extension.
  Change both together.
