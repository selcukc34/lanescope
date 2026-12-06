## TWX changes

### Synthetic App (SYN): 1\.0

base App - 1.0.twx, head App - 1.1.twx

| | Added | Removed | Changed |
| --- | ---: | ---: | ---: |
| Processes | 0 | 0 | 1 |
| Services | 1 | 1 | 2 |
| Activities | 1 | 1 | 5 |
| Flows | 2 | 1 | 0 |
| Scripts | 1 | 0 | 1 |
| Mappings | 1 | 0 | 1 |
| Variables | 0 | 0 | 0 |
| Business objects | 0 | 0 | 1 |
| Other objects | 0 | 0 | 2 |
| Toolkits | 0 | 0 | 1 |

Objects: 1 added, 1 removed, 6 changed, 7 unchanged; layout only: 1 object(s), 2 element(s).

**Toolkits**

- Snapshot changed: Synthetic Kit (SYNKIT) 1\.0 → 1\.1

<sub>6 reading issue(s), see the full report.</sub>

<a id="twx-diff-fe29cdd5dd7d"></a>
<details>
<summary><b>Process</b> Synthetic Order — changed</summary>

- Service task "Review Order": Called: "Price Order" → "Route Shipment" → calls [Route Shipment](#twx-diff-37d09dd2d2b3)
- Added Service task "Score" → calls [Score Order](#twx-diff-c0526568c285)
- Exclusive gateway "Approved?": Default flow: "no" → (none)
- End event "Completed": Renamed from "Done"
- Removed End event "Rejected"
- Added Flow "Review Order → Score"
- Added Flow "Score → Approved?"
- Removed Flow "no"
- Input mapping added: amount at Synthetic Order › Score: (none) → ` tw.local.total `
- 1 element(s) moved or resized (layout only)

</details>

<a id="twx-diff-39d2df8fc8b1"></a>
<details>
<summary><b>Service flow</b> Notify Customer — removed</summary>

- Activities: 2 (Send, Lost)
- Flows: 3
- Scripts: 0 (0 lines); mappings: 0
- Calls: 1\.00000000-0000-4000-8000-0000000000af, Send Notice

</details>

<a id="twx-diff-31d09460d4b3"></a>
<details>
<summary><b>Service flow</b> Price Order — changed</summary>

- Script task "Compute Total": Script: changed (+2 −1 lines)
- Script changed (+2 −1 lines): Price Order › Compute Total › script

```diff
@@ -1,1 +1,2 @@
-tw.local.total = tw.local.amount * 1.2;
+var rate = 1.25;
+tw.local.total = tw.local.amount * rate;
```

- Called by: [Route Shipment › Call Price](#twx-diff-37d09dd2d2b3)

</details>

<a id="twx-diff-37d09dd2d2b3"></a>
<details>
<summary><b>Service flow</b> Route Shipment — changed</summary>

- Nested service "Call Price": Input mappings: changed: amount → calls [Price Order](#twx-diff-31d09460d4b3)
- Input mapping changed: amount at Route Shipment › Call Price: ` ""10"" ` → ` ""20"" `
- Called by: Nightly Check; On Carrier Update; [Synthetic Order › Review Order](#twx-diff-fe29cdd5dd7d); Track Shipment › Rate Parcels

</details>

<a id="twx-diff-c0526568c285"></a>
<details>
<summary><b>Service flow</b> Score Order — added</summary>

- Inputs: amount: Decimal
- Activities: 1 (Compute Score)
- Flows: 2
- Scripts: 1 (4 lines); mappings: 0
- Script added (+4 −0 lines): Score Order › Compute Score › script

```diff
@@ -1,0 +1,4 @@
+var score = tw.local.amount / 10;
+if (score > 5) {
+	score = 5;
+}
```

- Called by: [Synthetic Order › Score](#twx-diff-fe29cdd5dd7d)

</details>

<a id="twx-diff-4a61d1778b08"></a>
<details>
<summary><b>Business object</b> Parcel — changed</summary>

- Field added: insured (Boolean)

</details>

<a id="twx-diff-d59b4b20df5d"></a>
<details>
<summary><b>EPV</b> Shipping Settings — changed</summary>

- EPV variable changed: maxParcels: Default: "10" → "12"

</details>

<a id="twx-diff-2bd4e684946b"></a>
<details>
<summary><b>Environment variables</b> Environment Variables — changed</summary>

- Environment variable changed: CARRIER\_URL: Value (2093.3): "https://example.com" → "https://www.example.com"
- Environment variable changed: RETRIES: Default: "3" → "5"

</details>
