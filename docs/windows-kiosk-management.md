# ExamGuard Windows Kiosk Management

## Scope
Kiosk Management is exposed only inside the Platform Admin dashboard. The current UI is a compatibility and deployment-planning panel; it is not a device agent, installer, or remote lockdown controller.

## Supported deployment direction
- Prefer Windows Assigned Access with Microsoft Edge kiosk mode for school-owned exam PCs.
- Use a dedicated Windows exam account and configure Edge to open the institution's ExamGuard exam entry URL.
- Prefer Windows 11 Pro, Education, or Enterprise. Education/Enterprise may provide additional Keyboard Filter capabilities depending on the exact edition and configuration.
- Windows Home must be treated as limited; do not promise equivalent managed kiosk lockdown.
- Windows 10 deployments need a separate lifecycle/support decision because standard support ended on 2025-10-14.

## Required validation before enrollment
1. Record Windows version, edition, build, device owner and school asset identifier.
2. Confirm Assigned Access is available on that edition.
3. Configure and test Edge kiosk launch.
4. Test camera permission, exam session recovery, network interruption and administrator recovery.
5. Confirm that ordinary browser fullscreen is not being mistaken for OS-level kiosk lockdown.

## Security boundary
A web page cannot reliably disable Windows shell controls, force-close, Alt+Tab, OS-level app switching, or all reserved keyboard shortcuts. Device-level restrictions must be applied by Windows management. Always retain a controlled administrator recovery route.

## Not implemented yet
- Signed Windows enrollment agent / installer.
- Device registration and cryptographic enrollment.
- Live device health / kiosk status reporting.
- Remote policy deployment, update, revoke and recovery workflows.
- Automated edition detection from a managed endpoint.

Do not display a device as enrolled or locked down until a signed agent has authenticated and reported verified policy state.
