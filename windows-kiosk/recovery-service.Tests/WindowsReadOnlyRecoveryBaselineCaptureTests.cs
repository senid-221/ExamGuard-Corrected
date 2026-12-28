using Xunit;
using System.Text.Json;
using ExamGuard.RecoveryService;

namespace ExamGuard.RecoveryService.Tests;

public sealed class WindowsReadOnlyRecoveryBaselineCaptureTests
{
    [Fact]
    public void ParseAndValidate_AcceptsCompleteReadOnlyCandidate()
    {
        const string json = """
            {
              "assignedAccess": { "wasConfigured": false, "profileXml": null },
              "keyboardFilter": {
                "featureEnabled": false,
                "rules": [
                  { "key": "Predefined:Ctrl+Alt+Del", "action": "Enabled", "originalValue": false },
                  { "key": "Custom:Ctrl+V", "action": "Enabled", "originalValue": true }
                ]
              }
            }
            """;

        var captured = WindowsReadOnlyRecoveryBaselineCapture.ParseAndValidate(
            json, DateTimeOffset.Parse("2026-12-21T00:00:00Z"));

        Assert.False(captured.AssignedAccessState.GetProperty("wasConfigured").GetBoolean());
        Assert.Equal(2, captured.KeyboardFilterState.GetProperty("rules").GetArrayLength());
    }

    [Theory]
    [InlineData("""{"assignedAccess":{"wasConfigured":true,"profileXml":null},"keyboardFilter":{"featureEnabled":false,"rules":[]}}""")]
    [InlineData("""{"assignedAccess":{"wasConfigured":false,"profileXml":"unexpected"},"keyboardFilter":{"featureEnabled":false,"rules":[]}}""")]
    [InlineData("""{"assignedAccess":{"wasConfigured":false,"profileXml":null},"keyboardFilter":{"featureEnabled":false,"rules":[{"key":"x","action":"Enabled","originalValue":null}]}}""")]
    public void ParseAndValidate_RejectsIncompleteOrMalformedCandidate(string json)
    {
        Assert.Throws<InvalidDataException>(() =>
            WindowsReadOnlyRecoveryBaselineCapture.ParseAndValidate(
                json, DateTimeOffset.Parse("2026-12-21T00:00:00Z")));
    }

    [Fact]
    public void ParseAndValidate_RejectsNonUtcTimestamp()
    {
        const string json = """
            {"assignedAccess":{"wasConfigured":false,"profileXml":null},
             "keyboardFilter":{"featureEnabled":false,"rules":[]}}
            """;

        Assert.Throws<InvalidDataException>(() =>
            WindowsReadOnlyRecoveryBaselineCapture.ParseAndValidate(
                json, DateTimeOffset.Parse("2026-12-21T02:00:00+02:00")));
    }
}
