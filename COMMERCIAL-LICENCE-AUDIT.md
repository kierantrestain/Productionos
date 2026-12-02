# Commercial licence audit

**Release clearance: NO.** The checks below apply to the candidate source tree. A verified commercial package and complete release-specific inventory are pending.

## Candidate and evidence

- Default branch and PR base `claude/zen-volta-h99wya` at [`272d52dcd6e58be6dcb2cfd7fadcf53c961ee8b0`](https://github.com/kierantrestain/Productionos/tree/272d52dcd6e58be6dcb2cfd7fadcf53c961ee8b0).
- Compliance candidate inspected at [`a5e236c776ce4b733c941b3b5a2df1b16a273e25`](https://github.com/kierantrestain/Productionos/tree/a5e236c776ce4b733c941b3b5a2df1b16a273e25), [PR #1](https://github.com/kierantrestain/Productionos/pull/1).
- Candidate source version `1.1.1`.
- [Earlier release audit](COMMERCIAL-RELEASE-AUDIT.md) and [product licensing policy](PRODUCT-LICENSING.md).

[pnpm lockfile](pnpm-lock.yaml), [container recipe](Dockerfile) and [release report](docs/RELEASE_REPORT.md). The PR base is the repository’s default development branch.

[CycloneDX lockfile inventory](sbom.pnpm-lock.cdx.json) records the production package resolution. Coverage of optional platform packages, operating system and native libraries, build inputs, bundled assets and actual release files still requires artifact reconciliation.

[Installed npm licence evidence](NPM-LICENCE-EVIDENCE.md) records 345 package and version entries, including local notice hashes and packages absent from the audit installation.

## Commercial distribution permissions

| Hosted SaaS | Paid licence | Private deployment | White-label | Required notices | Overall |
| --- | --- | --- | --- | --- | --- |
| NO | NO | NO | NO | NO | NO |

Engineering must identify the origin and terms of incorporated source, design components and assets, and reconcile runtime packages and base-image layers with an actual release inventory. Business/legal must establish which independently owned material the distributing party has authority to license.
