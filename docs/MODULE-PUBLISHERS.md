# Check a third-party module before publishing

Pack the feature with [module pack](MODULE-COMMANDS.md). Use a scoped name such as `@shop/orders`. Include the actual license text and a line such as `SPDX-License-Identifier: MIT` in the notices. Include tests under the feature. Run those tests on each supported target using the declared bindings. Save the results in a separate file, for example `review.json`.

```json
{
  "schemaVersion": 1,
  "publisher": "shop",
  "license": "MIT",
  "state": "active",
  "sha256": "<archive digest from pack>",
  "tests": [
    {
      "target": "typescript",
      "bindings": [],
      "path": "src/features/orders/tests/total.test.ts",
      "sha256": "<test file digest in the manifest>",
      "passed": true
    }
  ]
}
```

## Review the archive offline

```sh
srijika module review orders.sjm --release review.json --json
```

Review reads local files only. A nonzero exit rejects malformed archives, mismatched publisher scopes or checksums, missing test records, unsupported bindings and the `withdrawn` state. The report covers declared evidence. It cannot establish account ownership, reproduce a test result or learn of a later withdrawal offline. Registry maintainers verify identity, licensing, supported versions and test results independently before publication. Re-run the checks for every new digest and target.

A registry may use static storage or a service implementing the same discovery, signed metadata and byte contract. Pin its identity and public key independently. Check fresh metadata before distribution. The enabled package remains usable locally without sign-in. Review does not upload code, enroll a publisher or enable discovery.
