using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Globalization;

namespace LiveSplit.ComponentUtil;

public class SigScanTarget
{
    public struct Signature
    {
        public byte[] Pattern;
        public bool[]? Mask;
        public int Offset;
    }

    public delegate IntPtr OnFoundCallback(Process? process, SignatureScanner scanner, IntPtr address);
    public OnFoundCallback? OnFound { get; set; }

    private readonly List<Signature> signatures = new();
    public ReadOnlyCollection<Signature> Signatures => signatures.AsReadOnly();

    public SigScanTarget() { }
    public SigScanTarget(int offset, params string[] signature) => AddSignature(offset, signature);
    public SigScanTarget(int offset, params byte[] signature) => AddSignature(offset, signature);
    public SigScanTarget(params string[] signature) : this(0, signature) { }
    public SigScanTarget(params byte[] signature) : this(0, signature) { }

    public void AddSignature(params string[] signature) => AddSignature(0, signature);
    public void AddSignature(params byte[] signature) => AddSignature(0, signature);

    public void AddSignature(int offset, params string[] signature)
    {
        string hex = string.Concat(string.Concat(signature).Where(character => !char.IsWhiteSpace(character)));
        if (hex.Length == 0 || hex.Length % 2 != 0)
            throw new ArgumentException("A signature needs whole bytes.", nameof(signature));

        var bytes = new byte[hex.Length / 2];
        var wildcards = new bool[bytes.Length];
        bool hasWildcards = false;
        for (int i = 0; i < bytes.Length; i++)
        {
            if (!byte.TryParse(hex.AsSpan(i * 2, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out bytes[i]))
            {
                wildcards[i] = true;
                hasWildcards = true;
            }
        }
        signatures.Add(new Signature { Pattern = bytes, Mask = hasWildcards ? wildcards : null, Offset = offset });
    }

    public void AddSignature(int offset, params byte[] signature)
    {
        ArgumentNullException.ThrowIfNull(signature);
        if (signature.Length == 0)
            throw new ArgumentException("A signature needs at least one byte.", nameof(signature));
        signatures.Add(new Signature { Pattern = signature, Offset = offset });
    }
}

internal sealed record ScanMemory(byte[] Bytes, IReadOnlyList<(int Start, int End)> Regions);

public class SignatureScanner
{
    private Process? process;
    private IntPtr address;
    private int size;
    private ScanMemory? snapshot;

    public Process? Process
    {
        get => process;
        set { process = value; snapshot = null; }
    }

    public IntPtr Address
    {
        get => address;
        set { address = value; snapshot = null; }
    }

    public int Size
    {
        get => size;
        set
        {
            ArgumentOutOfRangeException.ThrowIfNegative(value);
            size = value;
            snapshot = null;
        }
    }

    public byte[]? Memory
    {
        get => snapshot?.Bytes;
        set
        {
            snapshot = value is null ? null : new ScanMemory(value, [(0, value.Length)]);
            if (value is not null)
                size = value.Length;
        }
    }

    public SignatureScanner(Process process, IntPtr address, int size)
    {
        ArgumentNullException.ThrowIfNull(process);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(size);
        if (address == IntPtr.Zero)
            throw new ArgumentException("The scan needs a start address.", nameof(address));
        this.process = process;
        this.address = address;
        this.size = size;
    }

    public SignatureScanner(byte[] memory)
    {
        ArgumentNullException.ThrowIfNull(memory);
        Memory = memory;
    }

    public IntPtr Scan(SigScanTarget target) => Scan(target, 1);
    public IntPtr Scan(SigScanTarget target, int align) => ScanAll(target, align).FirstOrDefault();

    public IEnumerable<IntPtr> ScanAll(SigScanTarget target, int align = 1)
    {
        ArgumentNullException.ThrowIfNull(target);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(align);
        if (address.ToInt64() % align != 0)
            throw new ArgumentException("The scan address must be aligned.", nameof(align));
        return FindMatches(target, align);
    }

    private IEnumerable<IntPtr> FindMatches(SigScanTarget target, int alignment)
    {
        if (snapshot is null && process is not null)
            snapshot = GameMemory.For(process).ReadScanMemory(address, size);
        if (snapshot is not { } memory)
            yield break;

        foreach (var signature in target.Signatures)
        {
            int firstFixed = signature.Mask is null ? 0 : Array.IndexOf(signature.Mask, false);
            foreach (var (start, end) in memory.Regions)
            {
                int last = end - signature.Pattern.Length;
                long first = ((long)start + alignment - 1) / alignment * alignment;
                for (long position = first; position <= last; position += alignment)
                {
                    int offset = (int)position;
                    if (firstFixed >= 0 && memory.Bytes[offset + firstFixed] != signature.Pattern[firstFixed])
                        continue;
                    if (!Matches(memory.Bytes, offset, signature))
                        continue;
                    IntPtr match = address + offset + signature.Offset;
                    yield return target.OnFound is { } onFound ? onFound(process, this, match) : match;
                }
            }
        }
    }

    private static bool Matches(byte[] bytes, int offset, SigScanTarget.Signature signature)
    {
        if (signature.Mask is null)
            return bytes.AsSpan(offset, signature.Pattern.Length).SequenceEqual(signature.Pattern);
        for (int i = 0; i < signature.Pattern.Length; i++)
        {
            if (!signature.Mask[i] && bytes[offset + i] != signature.Pattern[i])
                return false;
        }
        return true;
    }
}
