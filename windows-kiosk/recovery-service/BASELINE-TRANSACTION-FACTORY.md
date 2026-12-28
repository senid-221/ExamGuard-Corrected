# Captured baseline transaction factory

This change adds an explicit orchestration boundary between the read-only Windows capture and the protected transaction store.

- Requires valid transaction, device, and session identifiers.
- Invokes the read-only capture provider and validates both adapter states again.
- Serializes baseline snapshot schema v2 with transaction, device, session, and attempt IDs,
  plus exactly the Assigned Access and Keyboard Filter original states; computes SHA-256 and
  persists the immutable manifest through the protected store.
- Legacy v1 manifests remain readable for diagnostics, but do not satisfy the new attempt-bound
  lease bridge contract.
- The store's initial journal state is `Captured`; this factory performs no further state transition.

## Safety boundary

Creating this record does **not** enable Assigned Access, enable/disable Keyboard Filter, apply kiosk lockdown, register restore adapters, execute a release command, or claim recovery readiness. The factory is not wired into exam start or the recovery command dispatcher. The active transaction slot remains occupied until a later authorized, verified terminal workflow clears it.

The live capture implementation still requires representative Windows 10/11 and edition testing. Missing or invalid provider data fails before the manifest is created.
