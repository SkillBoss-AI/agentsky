// The consumer app's own views on /v1, under /consumer so they stay apart from the platform resources of the same name:
// a person's workspaces, wallet, plans, connectors, Market, Sky, search, a chat's sharing, Channels and the developer hub.
// The Mac app called each of them on its private desktop routes; each /v1 route runs the handler that route ran.
// Generated from the reference #5242 wrote by hand; the definitions here are now its source.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation, noInput } from "../define";

const readConsumerBalance = operation({
  id: "consumer.readConsumerBalance",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/billing" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read your balance as the app shows it","description":"The balance shown beside your account in the app, and `spendableUsd`, the part of it that admits spending now (null when nothing limits it). The wallet belongs to the person, so the key must not be fixed to one workspace and `X-Universe` does not scope it. `GET /billing` is the platform's own view of the same wallet.","operationId":"readConsumerBalance","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"balanceUsd":{"type":"number"},"spendableUsd":{"type":["number","null"]}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read your balance as the app shows it (GET /consumer/billing).",
  clients: ["mac"],
});

const readConsumerBillingAccount = operation({
  id: "consumer.readConsumerBillingAccount",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/billing/account" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read your wallet as Billing shows it","description":"The balance split into purchased and bonus credit, the saved card's brand and last four digits, auto top-up and the latest payments and credits, as the app's Billing page shows them. Change auto top-up with `PATCH /billing/auto-topup`.","operationId":"readConsumerBillingAccount","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"balanceUsd":{"type":"number"},"purchasedBalanceUsd":{"type":"number"},"bonusBalanceUsd":{"type":"number"},"card":{"oneOf":[{"type":"object","properties":{"brand":{"type":"string"},"last4":{"type":"string"}}},{"type":"null"}]},"autoTopup":{"type":"object","properties":{"enabled":{"type":"boolean"},"optedOut":{"type":"boolean"},"thresholdUsd":{"type":"number"},"amountUsd":{"type":"number"},"hasCard":{"type":"boolean"},"failure":{"oneOf":[{"type":"object","properties":{"reason":{"type":"string"},"paused":{"type":"boolean"}}},{"type":"null"}]}}},"activity":{"type":"array","items":{"type":"object"}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read your wallet as Billing shows it (GET /consumer/billing/account).",
  clients: ["mac"],
});

const startConsumerTopup = operation({
  id: "consumer.startConsumerTopup",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/billing/topup" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Buy credit from an app","description":"`{amountUsd}` (one of the amounts the app offers) charges your saved card at once and answers `{charged: true, balanceUsd}`, or answers `{url}`: a card payment page that returns to agentsky.dev. Open it for the person; when it returns with its `session_id`, send `{sessionId}` to grant that payment's credit once, which answers `{state, amountUsd?}`. `POST /billing/topups` buys with a saved card or a wallet-pay page by `request_id`.","operationId":"startConsumerTopup","body":{"oneOf":[{"type":"object","required":["amountUsd"],"properties":{"amountUsd":{"type":"number"}}},{"type":"object","required":["sessionId"],"properties":{"sessionId":{"type":"string","pattern":"^cs_[A-Za-z0-9_]{1,250}$"}}}]},"responses":{"200":{"description":"Charged, a payment page, or a confirmed payment","content":{"application/json":{"schema":{"type":"object","properties":{"charged":{"type":"boolean"},"balanceUsd":{"type":"number"},"url":{"type":"string"},"state":{"type":"string"},"amountUsd":{"type":"number"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"502":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Buy credit from an app (POST /consumer/billing/topup).",
  clients: ["mac"],
});

const listConsumerPlans = operation({
  id: "consumer.listConsumerPlans",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/plans" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"List your plans as the composer shows them","description":"The model plans (subscriptions) in your personal workspace, one per provider with the name it goes by: `plans` connected and running agents, `reconnect` waiting to be signed in again. Every account and its state is on `GET /model-subscriptions?accounts=all`; this is the composer's summary of it.","operationId":"listConsumerPlans","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"plans":{"type":"array","items":{"type":"object","properties":{"provider":{"type":"string"},"name":{"type":"string"}}}},"reconnect":{"type":"array","items":{"type":"object","properties":{"provider":{"type":"string"},"name":{"type":"string"}}}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "List your plans as the composer shows them (GET /consumer/plans).",
  clients: ["mac"],
});

const listConsumerConnectors = operation({
  id: "consumer.listConsumerConnectors",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/connectors", query: { "q": z.string().optional(), "after": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Browse apps to connect, with your connections","description":"As the app's connector browser reads it, in the workspace the call is made in: with no query, the catalog's first page and your connections; `q` searches the catalog and `after` reads its next page. The platform's own catalog is `GET /connectors/apps`.","operationId":"listConsumerConnectors","parameters":[{"name":"q","in":"query","required":false,"schema":{"type":"string"}},{"name":"after","in":"query","required":false,"schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Browse apps to connect, with your connections (GET /consumer/connectors).",
  clients: ["mac"],
});

const connectConsumerConnector = operation({
  id: "consumer.connectConsumerConnector",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/connectors/connect" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Start connecting an app","description":"Answers `{url}`, the app's consent page. Open it for the person; consent is theirs to give.","operationId":"connectConsumerConnector","body":{"type":"object","required":["app"],"properties":{"app":{"type":"string","description":"The app's slug."}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"url":{"type":"string"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"502":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Start connecting an app (POST /consumer/connectors/connect).",
  clients: ["mac"],
});

const disconnectConsumerConnector = operation({
  id: "consumer.disconnectConsumerConnector",
  host: "agent-use",
  http: { method: "DELETE", path: "/consumer/connectors/connections/{id}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: {"summary":"Disconnect an app","operationId":"disconnectConsumerConnector","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"disconnected":{"type":"boolean"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Disconnect an app (DELETE /consumer/connectors/connections/{id}).",
  clients: ["mac"],
});

const readConsumerConnectorSharing = operation({
  id: "consumer.readConsumerConnectorSharing",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/connectors/sharing" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read what you share with team workspaces","description":"Your connections, the team workspaces you can share them with, what you share and with what uses, and what teammates share. `sharing` is null when none of your team workspaces has sharing.","operationId":"readConsumerConnectorSharing","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"sharing":{"type":["object","null"]}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read what you share with team workspaces (GET /consumer/connectors/sharing).",
  clients: ["mac"],
});

const setConsumerConnectorSharing = operation({
  id: "consumer.setConsumerConnectorSharing",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/connectors/sharing" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Share a connection with a team workspace, or stop","operationId":"setConsumerConnectorSharing","body":{"type":"object","required":["workspace","connectionId","shared"],"properties":{"workspace":{"type":"string"},"connectionId":{"type":"string"},"shared":{"type":"boolean"}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"shared":{"type":"boolean"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Share a connection with a team workspace, or stop (POST /consumer/connectors/sharing).",
  clients: ["mac"],
});

const listConsumerMarket = operation({
  id: "consumer.listConsumerMarket",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/market" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read the Agent Market as the app shows it","description":"Your own agents first, then every listed agent an engine is offered for, each with the facts its card states, and the categories in use, in the workspace the call is made in. The platform's own catalog is `GET /catalog/agents`.","operationId":"listConsumerMarket","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"agents":{"type":"array","items":{"type":"object"}},"categories":{"type":"array","items":{"type":"object"}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read the Agent Market as the app shows it (GET /consumer/market).",
  clients: ["mac"],
});

const useConsumerMarketAgent = operation({
  id: "consumer.useConsumerMarketAgent",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/market" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Start a Market agent as a chat","description":"Starts a listed agent and opens it as a thread of yours, as the app's Use does. With `text`, that is the first message; an agent that asks a fee holds it until the price is confirmed in the conversation. Hosted products start through `POST /threads/experiences`.","operationId":"useConsumerMarketAgent","body":{"type":"object","required":["handle"],"properties":{"handle":{"type":"string"},"text":{"type":"string","maxLength":20000}}},"responses":{"201":{"description":"Started","content":{"application/json":{"schema":{"type":"object","properties":{"playgroundId":{"type":"string","description":"The thread."},"sessionId":{"type":"string"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"402":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Start a Market agent as a chat (POST /consumer/market).",
  clients: ["mac"],
});

const readConsumerMarketAgent = operation({
  id: "consumer.readConsumerMarketAgent",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/market/{handle}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read one Market agent","description":"What it does, what it needs, how it is paid and how to start it, as its page in the app states it.","operationId":"readConsumerMarketAgent","parameters":[{"name":"handle","in":"path","required":true,"schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"agent":{"type":"object"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read one Market agent (GET /consumer/market/{handle}).",
  clients: ["mac"],
});

const readConsumerSkyAvailability = operation({
  id: "consumer.readConsumerSkyAvailability",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/sky" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Whether the app shows Sky","description":"`available`, and `thread_id`, the thread that shows Sky in the workspace the call is made in.","operationId":"readConsumerSkyAvailability","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"available":{"type":"boolean"},"thread_id":{"type":"string"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Whether the app shows Sky (GET /consumer/sky).",
  clients: ["mac"],
});

const openConsumerSky = operation({
  id: "consumer.openConsumerSky",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/sky" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Open Sky's chat","description":"Opens your Sky in the workspace the call is made in and answers `thread_id`, the thread that shows it, made on first use; null where Sky is not on there. Sky itself is `POST /sky`.","operationId":"openConsumerSky","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"thread_id":{"type":["string","null"]}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Open Sky's chat (POST /consumer/sky).",
  clients: ["mac"],
});

const readConsumerSkyFollowUps = operation({
  id: "consumer.readConsumerSkyFollowUps",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/sky/follow-ups" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read Sky's follow-ups with the thread that shows Sky","description":"Every open matter of your Sky, those needing you first, as `GET /sky/follow-ups` answers them (empty where Sky is not on), and `thread_id`, the thread that shows Sky. Stop following one with `DELETE /sky/follow-ups/{task}`.","operationId":"readConsumerSkyFollowUps","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"follow_ups":{"type":"array","items":{"type":"object"}},"thread_id":{"type":"string"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read Sky's follow-ups with the thread that shows Sky (GET /consumer/sky/follow-ups).",
  clients: ["mac"],
});

const searchConsumerContext = operation({
  id: "consumer.searchConsumerContext",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/context/search", query: { "q": z.string().optional(), "scope": z.string().optional(), "limit": z.string().optional(), "cursor": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Search everything the app's search reaches","description":"The platform's context (`GET /context/search`) and the app's own sources, in the workspace the call is made in, with the same grammar, query and page shape: `q`, `scope`, `limit` and the `cursor` of the page before.","operationId":"searchConsumerContext","parameters":[{"name":"q","in":"query","required":true,"schema":{"type":"string"}},{"name":"scope","in":"query","required":false,"schema":{"type":"string"}},{"name":"limit","in":"query","required":false,"schema":{"type":"integer","minimum":1,"maximum":100}},{"name":"cursor","in":"query","required":false,"schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Search everything the app's search reaches (GET /consumer/context/search).",
  clients: ["mac"],
});

const readConsumerContext = operation({
  id: "consumer.readConsumerContext",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/context/read", query: { "ref": z.string().optional(), "offset": z.string().optional() } },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read the source behind a search hit","operationId":"readConsumerContext","parameters":[{"name":"ref","in":"query","required":true,"schema":{"type":"string"},"description":"The hit's `ref`, as JSON."},{"name":"offset","in":"query","required":false,"schema":{"type":"integer","minimum":0},"description":"The text offset to continue from."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read the source behind a search hit (GET /consumer/context/read).",
  clients: ["mac"],
});

const readConsumerDeveloperHub = operation({
  id: "consumer.readConsumerDeveloperHub",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/developer" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read the Developer & API hub","description":"The quick start as the sky CLI and as curl, the API reference's address, and every Developer section with the address it opens at.","operationId":"readConsumerDeveloperHub","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"quickstart":{"type":"object"},"reference":{"type":"string"},"sections":{"type":"array","items":{"type":"object","properties":{"key":{"type":"string"},"group":{"type":"string"},"label":{"type":"string"},"description":{"type":"string"},"href":{"type":"string"}}}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read the Developer & API hub (GET /consumer/developer).",
  clients: ["mac"],
});

const consumerChannelConnectPage = operation({
  id: "consumer.consumerChannelConnectPage",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/channels" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Where to connect a chat app to your default agent","description":"Answers `{url}`: Slack's authorization or install page or the agent's console page for `slack` and `discord`, and the app's Channels page, where that app's steps start, for `lark` and `whatsapp`. Open it for the person. The platform's own channel records are `/channels`.","operationId":"consumerChannelConnectPage","body":{"type":"object","required":["platform"],"properties":{"platform":{"type":"string","enum":["slack","discord","lark","whatsapp"]}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"url":{"type":"string"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Where to connect a chat app to your default agent (POST /consumer/channels).",
  clients: ["mac"],
});

const readConsumerSessionAccess = operation({
  id: "consumer.readConsumerSessionAccess",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/sessions/{id}/access" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read who may use a chat","description":"Who may use the session's thread and who may read it, and what you are to it, as the app's share dialog reads it. The platform's own session access is `GET /sessions/{id}/access`.","operationId":"readConsumerSessionAccess","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read who may use a chat (GET /consumer/sessions/{id}/access).",
  clients: ["mac"],
});

const changeConsumerSessionAccess = operation({
  id: "consumer.changeConsumerSessionAccess",
  host: "agent-use",
  http: { method: "PATCH", path: "/consumer/sessions/{id}/access" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Change who may use a chat","description":"The owner changes who may use the thread (`visibility`), who may read it (`add_viewers`, `remove_viewers`, with `browser_visible`), or whether it uses their logins (`logins_shared`). Answers the access as it now is; 404 `not_owner` for anyone else.","operationId":"changeConsumerSessionAccess","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"body":{"type":"object","additionalProperties":false,"properties":{"visibility":{"type":"string","enum":["workspace","private"]},"browser_visible":{"type":"boolean"},"add_viewers":{"type":"array","maxItems":100,"items":{"type":"string","maxLength":320}},"remove_viewers":{"type":"array","maxItems":100,"items":{"type":"string","maxLength":320}},"logins_shared":{"type":"object","required":["enabled"],"additionalProperties":false,"properties":{"enabled":{"type":"boolean"},"sites":{"type":"array","maxItems":200,"items":{"type":"string","maxLength":253}}}}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object"}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Change who may use a chat (PATCH /consumer/sessions/{id}/access).",
  clients: ["mac"],
});

const readConsumerSessionLink = operation({
  id: "consumer.readConsumerSessionLink",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/sessions/{id}/link" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read a chat's link","description":"`{token, access, url}`, or `{token: null}` when the link is off. Owner only.","operationId":"readConsumerSessionLink","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"token":{"type":["string","null"]},"access":{"type":"string","enum":["view","prompt"]},"url":{"type":"string"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read a chat's link (GET /consumer/sessions/{id}/link).",
  clients: ["mac"],
});

const turnOnConsumerSessionLink = operation({
  id: "consumer.turnOnConsumerSessionLink",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/sessions/{id}/link" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Turn a chat's link on","description":"To read (`view`, the default) or to send messages (`prompt`). Changing the level replaces the URL. Owner only.","operationId":"turnOnConsumerSessionLink","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"body":{"type":"object","properties":{"access":{"type":"string","enum":["view","prompt"]}}},"bodyRequired":false,"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"token":{"type":"string"},"access":{"type":"string"},"url":{"type":"string"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Turn a chat's link on (POST /consumer/sessions/{id}/link).",
  clients: ["mac"],
});

const turnOffConsumerSessionLink = operation({
  id: "consumer.turnOffConsumerSessionLink",
  host: "agent-use",
  http: { method: "DELETE", path: "/consumer/sessions/{id}/link" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: {"summary":"Turn a chat's link off","description":"The URL stops opening at once. Owner only.","operationId":"turnOffConsumerSessionLink","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"token":{"type":"null"}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Turn a chat's link off (DELETE /consumer/sessions/{id}/link).",
  clients: ["mac"],
});

const readConsumerCompletionAnswer = operation({
  id: "consumer.readConsumerCompletionAnswer",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/sessions/{id}/completion-answer" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Read whether a chat did the job","description":"Your answer to \"did this do the job?\" for one of your conversations: `didTheJob` true, false or null when not answered.","operationId":"readConsumerCompletionAnswer","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"didTheJob":{"type":["boolean","null"]}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Read whether a chat did the job (GET /consumer/sessions/{id}/completion-answer).",
  clients: ["mac"],
});

const writeConsumerCompletionAnswer = operation({
  id: "consumer.writeConsumerCompletionAnswer",
  host: "agent-use",
  http: { method: "PUT", path: "/consumer/sessions/{id}/completion-answer" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Record whether a chat did the job","operationId":"writeConsumerCompletionAnswer","parameters":[{"name":"id","in":"path","required":true,"schema":{"type":"string"},"description":"Session id."}],"body":{"type":"object","required":["didTheJob"],"properties":{"didTheJob":{"type":"boolean"}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"didTheJob":{"type":"boolean"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Record whether a chat did the job (PUT /consumer/sessions/{id}/completion-answer).",
  clients: ["mac"],
});

const listConsumerWorkspaces = operation({
  id: "consumer.listConsumerWorkspaces",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/workspaces" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"List your workspaces","description":"Your own workspace and every other workspace you belong to, as the app's workspace switcher lists them. Answers for the person, whatever workspace the key or `X-Universe` names.","operationId":"listConsumerWorkspaces","responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"own":{"oneOf":[{"$ref":"#/components/schemas/ConsumerWorkspace"},{"type":"null"}]},"workspaces":{"type":"array","items":{"$ref":"#/components/schemas/ConsumerWorkspace"}}}}}}},"401":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "List your workspaces (GET /consumer/workspaces).",
  clients: ["mac"],
});

const createConsumerWorkspace = operation({
  id: "consumer.createConsumerWorkspace",
  host: "agent-use",
  http: { method: "POST", path: "/consumer/workspaces" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: {"summary":"Create a workspace","description":"Creates a team workspace you own, as the app's New workspace does.","operationId":"createConsumerWorkspace","body":{"type":"object","required":["name"],"properties":{"name":{"type":"string","maxLength":80}}},"responses":{"201":{"description":"Created","content":{"application/json":{"schema":{"type":"object","properties":{"workspace":{"type":"object","properties":{"slug":{"type":"string"},"name":{"type":"string"}}}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Create a workspace (POST /consumer/workspaces).",
  clients: ["mac"],
});

const deleteConsumerWorkspace = operation({
  id: "consumer.deleteConsumerWorkspace",
  host: "agent-use",
  http: { method: "DELETE", path: "/consumer/workspaces/{slug}" },
  scope: "write",
  effect: "destructive",
  input: noInput,
  surfaces: { openapi: {"summary":"Delete a workspace","description":"Permanently deletes a workspace you own: its sessions stop, its content is removed and its wallet balance returns as the deletion preview says. Read `GET /consumer/workspaces/{slug}/deletion` first.","operationId":"deleteConsumerWorkspace","parameters":[{"name":"slug","in":"path","required":true,"schema":{"type":"string"}}],"responses":{"200":{"description":"Deleted","content":{"application/json":{"schema":{"type":"object","properties":{"deleted":{"type":"object","properties":{"slug":{"type":"string"},"sessions_stopped":{"type":"integer"},"wallet_returned_micros":{"type":"integer"}}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Delete a workspace (DELETE /consumer/workspaces/{slug}).",
  clients: ["mac"],
});

const previewConsumerWorkspaceDeletion = operation({
  id: "consumer.previewConsumerWorkspaceDeletion",
  host: "agent-use",
  http: { method: "GET", path: "/consumer/workspaces/{slug}/deletion" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: {"summary":"Preview deleting a workspace","description":"What deleting the workspace would remove, where its wallet balance goes, and whether you may delete it (`can_delete`, with `blockers` when not).","operationId":"previewConsumerWorkspaceDeletion","parameters":[{"name":"slug","in":"path","required":true,"schema":{"type":"string"}}],"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","properties":{"preview":{"type":"object","properties":{"workspace":{"type":"object","properties":{"slug":{"type":"string"},"name":{"type":"string"},"created_at":{"type":"string","format":"date-time"}}},"can_delete":{"type":"boolean"},"blockers":{"type":"array","items":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"}}}},"removes":{"type":"object","additionalProperties":{"type":"integer"}},"wallet":{"oneOf":[{"type":"object","properties":{"balance_micros":{"type":"integer"},"returns_to":{"type":["string","null"]}}},{"type":"null"}]}}}}}}}},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"404":{"description":"Error — { error: { code, message } }"}}} },
  agent: false,
  teach: "Preview deleting a workspace (GET /consumer/workspaces/{slug}/deletion).",
  clients: ["mac"],
});

export const consumerApp = { readConsumerBalance, readConsumerBillingAccount, startConsumerTopup, listConsumerPlans, listConsumerConnectors, connectConsumerConnector, disconnectConsumerConnector, readConsumerConnectorSharing, setConsumerConnectorSharing, listConsumerMarket, useConsumerMarketAgent, readConsumerMarketAgent, readConsumerSkyAvailability, openConsumerSky, readConsumerSkyFollowUps, searchConsumerContext, readConsumerContext, readConsumerDeveloperHub, consumerChannelConnectPage, readConsumerSessionAccess, changeConsumerSessionAccess, readConsumerSessionLink, turnOnConsumerSessionLink, turnOffConsumerSessionLink, readConsumerCompletionAnswer, writeConsumerCompletionAnswer, listConsumerWorkspaces, createConsumerWorkspace, deleteConsumerWorkspace, previewConsumerWorkspaceDeletion };

export const CONSUMER_BILLING_OPERATIONS: AnyOperation[] = [readConsumerBalance, readConsumerBillingAccount, startConsumerTopup];

export const CONSUMER_BILLING_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/billing",
  operations: CONSUMER_BILLING_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_PLANS_OPERATIONS: AnyOperation[] = [listConsumerPlans];

export const CONSUMER_PLANS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/plans",
  operations: CONSUMER_PLANS_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_CONNECTORS_OPERATIONS: AnyOperation[] = [listConsumerConnectors, connectConsumerConnector, disconnectConsumerConnector, readConsumerConnectorSharing, setConsumerConnectorSharing];

export const CONSUMER_CONNECTORS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/connectors",
  operations: CONSUMER_CONNECTORS_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_MARKET_OPERATIONS: AnyOperation[] = [listConsumerMarket, useConsumerMarketAgent, readConsumerMarketAgent];

export const CONSUMER_MARKET_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/market",
  operations: CONSUMER_MARKET_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_SKY_OPERATIONS: AnyOperation[] = [readConsumerSkyAvailability, openConsumerSky, readConsumerSkyFollowUps];

export const CONSUMER_SKY_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/sky",
  operations: CONSUMER_SKY_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_CONTEXT_OPERATIONS: AnyOperation[] = [searchConsumerContext, readConsumerContext];

export const CONSUMER_CONTEXT_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/context",
  operations: CONSUMER_CONTEXT_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_DEVELOPER_OPERATIONS: AnyOperation[] = [readConsumerDeveloperHub];

export const CONSUMER_DEVELOPER_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/developer",
  operations: CONSUMER_DEVELOPER_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_CHANNELS_OPERATIONS: AnyOperation[] = [consumerChannelConnectPage];

export const CONSUMER_CHANNELS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/channels",
  operations: CONSUMER_CHANNELS_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_SESSIONS_OPERATIONS: AnyOperation[] = [readConsumerSessionAccess, changeConsumerSessionAccess, readConsumerSessionLink, turnOnConsumerSessionLink, turnOffConsumerSessionLink, readConsumerCompletionAnswer, writeConsumerCompletionAnswer];

export const CONSUMER_SESSIONS_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/sessions",
  operations: CONSUMER_SESSIONS_OPERATIONS,
  exceptions: [

  ],
});

export const CONSUMER_WORKSPACES_OPERATIONS: AnyOperation[] = [listConsumerWorkspaces, createConsumerWorkspace, deleteConsumerWorkspace, previewConsumerWorkspaceDeletion];

export const CONSUMER_WORKSPACES_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/consumer/workspaces",
  operations: CONSUMER_WORKSPACES_OPERATIONS,
  exceptions: [

  ],
});

/** Every operation here, in reference order. */
export const CONSUMER_APP_OPERATIONS: AnyOperation[] = [readConsumerBalance, readConsumerBillingAccount, startConsumerTopup, listConsumerPlans, listConsumerConnectors, connectConsumerConnector, disconnectConsumerConnector, readConsumerConnectorSharing, setConsumerConnectorSharing, listConsumerMarket, useConsumerMarketAgent, readConsumerMarketAgent, readConsumerSkyAvailability, openConsumerSky, readConsumerSkyFollowUps, searchConsumerContext, readConsumerContext, readConsumerDeveloperHub, consumerChannelConnectPage, readConsumerSessionAccess, changeConsumerSessionAccess, readConsumerSessionLink, turnOnConsumerSessionLink, turnOffConsumerSessionLink, readConsumerCompletionAnswer, writeConsumerCompletionAnswer, listConsumerWorkspaces, createConsumerWorkspace, deleteConsumerWorkspace, previewConsumerWorkspaceDeletion];
