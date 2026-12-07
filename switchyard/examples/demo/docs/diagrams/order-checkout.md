# Train `order-checkout`

A shop order settles (payment, stock, account side by side), then dispatches (email and pick task side by side); invoice orders also need signed terms; the test order is always voided.

- **Environments:** local
- **MCP requests:** allowed in local
- **Params:** `method` (string: card / invoice), `scenario` (string: happy / slow_warehouse / out_of_stock / card_declined / okta_down)

## Flow

```mermaid
flowchart LR
  entry(["Inbound: schedule / CI / MCP request"])
  subgraph order["order · web.place_order (web)"]
    direction TB
    order__add_to_cart["Add the product to the cart"]
    order__checkout["Check out"]
    order__read_order{{"Read the order number"}}
    order__add_to_cart --> order__checkout
    order__checkout --> order__read_order
  end
  subgraph grp_settle["parallel: settle"]
    direction TB
    subgraph payment["payment · stripe.payment_captured (stripe)"]
      direction TB
      payment__search{{"Search payments by order"}}
      payment__read_status{{"Read the status"}}
      payment__search --> payment__read_status
    end
    subgraph stock["stock · aws.stock_reserved (aws)"]
      direction TB
      stock__get_item{{"GetItem for the reservation"}}
    end
    subgraph account["account · okta.customer_verified (okta) · optional"]
      direction TB
      account__lookup{{"Look the user up by login"}}
    end
  end
  subgraph grp_dispatch["parallel: dispatch"]
    direction TB
    subgraph receipt["receipt · sendgrid.order_confirmation (sendgrid)"]
      direction TB
      receipt__activity{{"Search the activity feed"}}
      receipt__subject{{"Check the subject names the order"}}
      receipt__activity --> receipt__subject
    end
    subgraph pick["pick · jira.pick_task (jira)"]
      direction TB
      pick__search{{"Search the pick queue"}}
      pick__shelf{{"Check it names the reserved shelf"}}
      pick__search --> pick__shelf
    end
  end
  subgraph terms["terms · docusign.credit_terms (docusign) · if cars.payment.method is #quot;invoice#quot;"]
    direction TB
    terms__search{{"Search envelopes by subject"}}
  end
  subgraph finally_["finally: always runs"]
    direction LR
    subgraph void["void · stripe.void_test_order (stripe)"]
      direction TB
      void__void["Refund or void the payment"]
      void__release["Release stock and close the task"]
      void__void --> void__release
    end
  end
  entry --> order__add_to_cart
  order__read_order ==>|"handoff: order_id · wait ≤ 5s"| payment__search
  order__read_order ==>|"handoff: order_id · wait ≤ 6s"| stock__get_item
  order__read_order ==>|"handoff: email"| account__lookup
  order__read_order ==>|"handoff: order_id, email · wait ≤ 5s"| receipt__activity
  order__read_order ==>|"handoff: order_id · wait ≤ 5s"| pick__search
  stock__get_item ==>|"handoff: location · wait ≤ 5s"| pick__search
  order__read_order ==>|"handoff: order_id · wait ≤ 5s"| terms__search
  order__read_order -.->|"cleanup reads: order_id"| void__void
  jn_2(("then"))
  payment__read_status -.- jn_2
  stock__get_item -.- jn_2
  account__lookup -.- jn_2
  jn_2 -.-> receipt__activity
  jn_2 -.-> pick__search
  receipt__subject -. "then" .-> terms__search
  pick__shelf -. "then" .-> terms__search
  exit(["Outbound: manifest + notify"])
  terms__search -. "always" .-> void__void
  void__release --> exit
```

## Shape

| car | runs |
|---|---|
| payment | in parallel with stock, account (group `settle`) |
| stock | in parallel with payment, account (group `settle`) |
| account | in parallel with payment, stock (group `settle`); optional: its failure does not fail the run |
| receipt | in parallel with pick (group `dispatch`) |
| pick | in parallel with receipt (group `dispatch`) |
| terms | only if `cars.payment.method is "invoice"` |
| void | after the main line, always (cleanup) |

## Handoffs

| from | to | carries | wait | expectations | on break |
|---|---|---|---|---|---|
| order | payment | `order_id` ← `{{ cars.order.order_id }}` | ≤ 5 s, every 0.5 s ×1.5 | `status` one_of ["succeeded","open"] | stop |
| order | stock | `order_id` ← `{{ cars.order.order_id }}` | ≤ 6 s, every 0.5 s ×1.5 | — | stop |
| order | account | `email` ← `{{ cars.order.email }}` | — | — | stop |
| order | receipt | `order_id` ← `{{ cars.order.order_id }}`<br>`email` ← `{{ cars.order.email }}` | ≤ 5 s, every 0.5 s ×1.5 | — | stop |
| order, stock | pick | `order_id` ← `{{ cars.order.order_id }}`<br>`location` ← `{{ cars.stock.location }}` | ≤ 5 s, every 0.5 s ×1.5 | — | stop |
| order | terms | `order_id` ← `{{ cars.order.order_id }}` | ≤ 5 s, every 0.5 s ×1.5 | `status` equals "completed" | stop |
| order | void | `order_id` ← `{{ cars.order.order_id }}` | — | — | stop |

## Cars

### order · `web.place_order`

Puts a product in the cart and checks out with the chosen payment method.

- **System / adapter:** web / `module` · timeout 10 s · retries 0 · side effects: creates · requestable

```mermaid
flowchart TD
  in(("in: sku, quantity, method, email, scenario"))
  s__add_to_cart["Add the product to the cart"]
  s__checkout["Check out"]
  s__read_order{{"Read the order number"}}
  out(("handoff: order_id, total, method, email"))
  in --> s__add_to_cart
  s__add_to_cart --> s__checkout
  s__checkout --> s__read_order
  s__read_order --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Add the product to the cart | action |  |
| 2 | Check out | action |  |
| 3 | Read the order number | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `sku` | string | yes |  |
| `quantity` | number | yes |  |
| `method` | string | yes | card or invoice |
| `email` | string | yes |  |
| `scenario` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |
| `total` | number | yes |  |
| `method` | string | yes |  |
| `email` | string | yes |  |

### payment · `stripe.payment_captured`

Finds the order's payment in Stripe and reads its status and method.

- **System / adapter:** stripe / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: order_id"))
  s__search{{"Search payments by order"}}
  s__read_status{{"Read the status"}}
  out(("handoff: payment_id, status, method, amount"))
  in --> s__search
  s__search --> s__read_status
  s__read_status --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Search payments by order | check |  |
| 2 | Read the status | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `payment_id` | string | yes |  |
| `status` | string | yes | succeeded (card) |
| `method` | string | yes |  |
| `amount` | number | yes | In cents |

### stock · `aws.stock_reserved`

Finds the order's stock reservation in the warehouse table.

- **System / adapter:** aws / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: order_id"))
  s__get_item{{"GetItem for the reservation"}}
  out(("handoff: reservation_id, location, status"))
  in --> s__get_item
  s__get_item --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | GetItem for the reservation | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `reservation_id` | string | yes |  |
| `location` | string | yes | Shelf the picker goes to |
| `status` | string | yes |  |

### account · `okta.customer_verified`

Looks the customer up in Okta by email and checks the account is active.

- **System / adapter:** okta / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: email"))
  s__lookup{{"Look the user up by login"}}
  out(("handoff: user_id, status"))
  in --> s__lookup
  s__lookup --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Look the user up by login | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `email` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `user_id` | string | yes |  |
| `status` | string | yes |  |

### receipt · `sendgrid.order_confirmation`

Finds the order confirmation in SendGrid's activity feed and checks it was delivered.

- **System / adapter:** sendgrid / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: order_id, email"))
  s__activity{{"Search the activity feed"}}
  s__subject{{"Check the subject names the order"}}
  out(("handoff: message_id, subject"))
  in --> s__activity
  s__activity --> s__subject
  s__subject --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Search the activity feed | check |  |
| 2 | Check the subject names the order | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |
| `email` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `message_id` | string | yes |  |
| `subject` | string | yes |  |

### pick · `jira.pick_task`

Finds the warehouse pick task for the order and checks it sends the picker to the reserved shelf.

- **System / adapter:** jira / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: order_id, location"))
  s__search{{"Search the pick queue"}}
  s__shelf{{"Check it names the reserved shelf"}}
  out(("handoff: key, status"))
  in --> s__search
  s__search --> s__shelf
  s__shelf --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Search the pick queue | check |  |
| 2 | Check it names the reserved shelf | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |
| `location` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `key` | string | yes |  |
| `status` | string | yes |  |

### terms · `docusign.credit_terms`

Finds the order's net-30 credit-terms envelope in DocuSign and checks it was signed.

- **System / adapter:** docusign / `module` · timeout 10 s · retries 0 · side effects: none · requestable

```mermaid
flowchart TD
  in(("in: order_id"))
  s__search{{"Search envelopes by subject"}}
  out(("handoff: envelope_id, status"))
  in --> s__search
  s__search --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Search envelopes by subject | check |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `envelope_id` | string | yes |  |
| `status` | string | yes |  |

### void · `stripe.void_test_order`

Refunds or voids the test order's payment and releases everything the order created.

- **System / adapter:** stripe / `module` · timeout 10 s · retries 0 · side effects: deletes · requestable

```mermaid
flowchart TD
  in(("in: order_id"))
  s__void["Refund or void the payment"]
  s__release["Release stock and close the task"]
  out(("handoff: released"))
  in --> s__void
  s__void --> s__release
  s__release --> out
```

**Steps**

| # | step | kind | description |
|---|---|---|---|
| 1 | Refund or void the payment | action |  |
| 2 | Release stock and close the task | action |  |

**Inputs**

| name | type | required | description |
|---|---|---|---|
| `order_id` | string | yes |  |

**Outputs**

| name | type | required | description |
|---|---|---|---|
| `released` | string | yes | What was released |
