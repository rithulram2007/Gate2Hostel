# Read-only reconciliation and media review

## Reconciliation procedure

Compare wallet balances with successful signed ledger entries using exact decimal amounts where available and paise precision. Identify security refunds using their description or the legacy orderless ₹500 convention. A balance-to-ledger difference alone does not establish whether the balance or the old ledger is wrong. Check opening balances, missing entries, deposit history, and backups before approving any adjustment.

To repeat the aggregate report, provide a read-only MongoDB connection with an explicit database name through `GATE2HOSTEL_RECONCILE_URI`, then run `node backend/scripts/reconcileReadOnly.js` from the repository root. The report omits account identifiers and asset URLs. For item-by-item review, work from a protected copy of the data and keep findings outside Git.

## Legacy Cloudinary attachments

The database result covers only references on orders in the inspected instance. A former public Cloudinary URL can remain directly accessible even after app access is restricted or a reference has been removed. Review Cloudinary's own inventory after provider access is authorized, including unreferenced assets and derived variants. Keep profile photos and order media classified separately.

1. Export a private inventory from the Cloudinary Console or Admin API for the relevant product environment. Match candidate public order assets to a backup or approved order records. Save a private mapping of old references, asset IDs and proposed new identifiers. Leave ambiguous assets for manual review.
2. Rehearse with synthetic assets and a staging database. Upload a private `authenticated` copy, verify its content and delivery format, and verify that unsigned access is denied. Stage the `attachmentMedia` value as `<public_id>.<format>`. Keep the mapping and backups encrypted and outside Git.
3. After explicit migration approval, update each matching order reference conditionally and clear its legacy `attachmentImage` only after the private copy and authorized route have been verified. Test an unauthenticated request, a nonparticipant and a former partner. Keep a private recovery copy so a failure can be repaired without switching a file back to public delivery.
4. After validation and retention approval, remove the former public asset and request CDN invalidation for the original and derived URLs. Verify old links without credentials after invalidation completes. Previously downloaded copies and third-party caches may remain outside your control. [Cloudinary access control](https://cloudinary.com/documentation/control_access_to_media) · [Cloudinary Upload API](https://cloudinary.com/documentation/image_upload_api_reference)
