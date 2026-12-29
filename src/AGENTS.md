## Tests

- Put each regression at the boundary that exposed it. When a table already covers that path, add the missing input there. Keep separate cases for different permissions, transports or lifecycle events.
- Use real rows in an existing PGlite suite for query behavior. A mock that interprets SQL can agree with a broken query.
- Give negative checks a positive control. For keyboard actions, focus the control and let the component handle the key. For sorting, choose data that changes order.
- Load expensive modules after the mocks are ready and before the first timed render. A late render can leak into the next test after cleanup.
