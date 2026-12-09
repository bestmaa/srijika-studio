# Generated admin and dashboard navigation

The screens below specify the Orders example for [#35](https://github.com/bestmaa/srijika-studio/issues/35). They describe a proposed React admin app. Resource authors use Studio. Operators sign in to the deployed admin with the permissions assigned by their application.

## Choose the deployment

| App              | Same host | Separate deployment  | Audience               |
| ---------------- | --------- | -------------------- | ---------------------- |
| API              | `/api`    | `api.example.com`    | Authorized API clients |
| Admin            | `/admin`  | `ops.example.com/`   | Operations staff       |
| Storefront       | `/`       | `shop.example.com`   | Customers              |
| Seller dashboard | `/seller` | `seller.example.com` | Sellers                |

Enable the admin per environment and set its host and mount path. Reserve its configured prefix, including when it is disabled, so the storefront fallback cannot accidentally claim an admin deep link. An API-only deployment serves the API and returns 404 for unmounted admin pages. For an enabled admin, signed-out visitors go to sign-in with a same-origin return path. A signed-in visitor who lacks access sees a forbidden state. Validate host and path collisions during workspace planning.

A user with multiple authorized destinations gets an app switcher. Each destination keeps its own URL, route history and session requirements. Someone with only one destination sees its name. Enforce workspace, record, field and action permission on the server for every request.

## Configure a resource in Studio

```text
Commerce / API / Resources / Orders
Operations             Policy              Public route
[x] List               staff               GET /api/orders
[x] Read               staff               GET /api/orders/:id
[x] Create             order-entry         POST /api/orders
[ ] Update
[ ] Delete
Custom actions         cancel              order-manager
                                      [Review changes]
```

Review shows the declaration diff, affected routes, client methods and screens. Applying updates the handwritten declaration through the shared planner. Published metadata drives the generated admin. Operators see only actions they can invoke. Editing operation checkboxes requires source-authoring access in Studio.

## Find an order

```text
Commerce admin [Switch app]             Signed in as Lee
Resources         Orders                                [Create order]
  Orders          Status [Pending v]       Search by order ID [     ]
Explore           Order       Customer       Status       Updated
  Connections     #1042       River Market   Pending      10:32
                  #1041       West Shop      Pending      09:48
                  Previous                     Page 1         Next
```

The URL retains permitted filters, sorting and pagination so Back restores the list. Search renders only for a declared searchable field. Open an order through the linked identifier. A read-only operator sees the list and details with values rendered as text. A writable field becomes an input only when the record and field policies allow it.

## Inspect or update a record

```text
Orders / #1042                               [View connections]
Status       Pending
Customer     River Market
Note         [Deliver after 14:00                          ]
                                                   [Save note]
Actions      [Cancel order]
```

Show Create, Save and Cancel independently according to their operation permissions. Cancel opens a confirmation form with the order ID, current state and reason. Submit invokes the named operation and returns focus to the result. A concurrent state change keeps the user's input and offers a refresh. Link field errors to their inputs. On rejection by the server, retain the form values allowed for that user and show the operation error. A revoked read permission clears the record and displays the forbidden state.

## Follow a connection

```text
Connections / Orders                       Find a field or operation
Selected     Order.status                  [Upstream] [Downstream]
Used by      cancel                        reads status before transition
             list orders                   permits filtering on status
               seller dashboard            calls list orders
             order detail                  displays status
                                        [View as list]
```

Selecting a neighbor makes it the focus and adds it to a breadcrumb. Back restores the previous node and direction. Deep links identify the app and stable node ID. The server filters both nodes and edges before sending them. Keep private file paths out of operator views. Authorized developers can open a corresponding source location in the editor. Show an external consumer at the published contract boundary when its downstream source is unknown.

## Keyboard, narrow screens and feedback

- Tab moves from the app switcher to navigation, filters, record links and actions. Enter opens the focused item. Escape closes a menu or dialog and returns focus to its trigger. Mark the current resource and announce validation and action results.
- On narrow screens put navigation in a dismissible drawer, collapse filters under a button with the active count, and show orders as labeled rows. Display graph connections as an ordered list with reason and direction. Keep record actions in normal reading order.
- While loading, preserve the page heading and announce progress. For an empty collection show Create only to a permitted user. For empty search results retain the filters and offer Clear filters. On a failed read, show Retry. A forbidden response reveals neither record values nor graph neighbors.
- Verify a read-only account, an operator with write access, a seller restricted to their own records and a signed-out deep link. Exercise both a custom admin prefix and an API-only deployment.
