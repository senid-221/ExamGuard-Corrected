using System.Text;

namespace ExamGuard.RecoveryService;

public interface ITrustedLeasePublicKeyStore
{
    string ReadPublicKeyPem(string keyId);
}

/// <summary>
/// Reads only trusted server public keys installed under ProgramData. It rejects
/// traversal, reparse points, oversized files, and private-key material.
/// </summary>
public sealed class TrustedLeasePublicKeyStore : ITrustedLeasePublicKeyStore
{
    private const int MaximumPemBytes = 16 * 1024;
    private readonly string _directory;

    public TrustedLeasePublicKeyStore(string directory)
    {
        if (string.IsNullOrWhiteSpace(directory))
            throw new ArgumentException("Trusted key directory is required.", nameof(directory));
        _directory = Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
    }

    public string ReadPublicKeyPem(string keyId)
    {
        if (string.IsNullOrWhiteSpace(keyId) || keyId.Length > 128 ||
            !keyId.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-'))
            throw new InvalidDataException("Trusted lease key ID is invalid.");

        var directory = new DirectoryInfo(_directory);
        if (!directory.Exists || (directory.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Trusted lease key directory is missing or redirected.");

        var path = Path.GetFullPath(Path.Combine(_directory, keyId + ".pem"));
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (!string.Equals(Path.GetDirectoryName(path), _directory, comparison))
            throw new InvalidDataException("Trusted lease key path escaped its protected directory.");

        var file = new FileInfo(path);
        if (!file.Exists || (file.Attributes & FileAttributes.ReparsePoint) != 0 ||
            file.Length is < 64 or > MaximumPemBytes)
            throw new InvalidDataException("Trusted lease public key file is missing, redirected, or oversized.");

        string pem;
        try
        {
            pem = new UTF8Encoding(false, true).GetString(File.ReadAllBytes(path));
        }
        catch (DecoderFallbackException ex)
        {
            throw new InvalidDataException("Trusted lease public key is not valid UTF-8.", ex);
        }

        if (!pem.StartsWith("-----BEGIN PUBLIC KEY-----", StringComparison.Ordinal) ||
            !pem.Contains("-----END PUBLIC KEY-----", StringComparison.Ordinal) ||
            pem.Contains("PRIVATE KEY", StringComparison.Ordinal))
            throw new InvalidDataException("Trusted lease key file must contain public SubjectPublicKeyInfo PEM only.");

        return pem;
    }
}
