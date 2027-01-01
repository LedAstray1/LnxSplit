using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace LiveSplit.ComponentUtil;

public sealed record ProcessModuleWow64Safe(string Name, string FileName, [property: JsonPropertyName("baseAddress")] ulong Address, ulong MemorySize)
{
    private ModuleVersionInfo? versionInfo;
    public string ModuleName => Name;
    [JsonIgnore]
    public IntPtr BaseAddress => unchecked((IntPtr)(long)Address);
    public int ModuleMemorySize => (int)Math.Min(MemorySize, (ulong)int.MaxValue);
    [JsonIgnore]
    public ModuleVersionInfo FileVersionInfo => versionInfo ??= ModuleVersionInfo.Read(FileName);
    public override string ToString() => ModuleName;
}

public enum ReadStringType { AutoDetect, UTF8, UTF16, ASCII }

// Use the read-only handle opened by LnxSplit for this game. The worker never
// receives the application's Linux memory-reading capability.
internal sealed class GameMemory(TextWriter protocol, int pid, int pointerSize, ProcessModuleWow64Safe[] modules)
{
    private const int ChunkSize = 64 * 1024;
    [ThreadStatic] internal static GameMemory? Current;
    private readonly int processId = pid;
    internal ProcessModuleWow64Safe[] Modules => modules;
    internal int PointerSize => pointerSize;

    internal static GameMemory For(Process process)
    {
        var current = Current;
        if (current is null || current.processId != process.Id)
            throw new InvalidOperationException("Game memory is available only for the attached process during ASL actions");
        return current;
    }

    internal byte[]? Read(IntPtr address, int size)
    {
        if (size < 0 || size > 16 * 1024 * 1024)
            throw new ArgumentOutOfRangeException(nameof(size));
        byte[] data = new byte[size];
        var start = unchecked((ulong)address.ToInt64());
        for (int cursor = 0; cursor < size; cursor += ChunkSize)
        {
            var count = Math.Min(ChunkSize, size - cursor);
            if (!ReadChunk(checked(start + (ulong)cursor), data.AsSpan(cursor, count)))
                return null;
        }
        return data;
    }

    internal ScanMemory ReadScanMemory(IntPtr address, int size)
    {
        if (size < 0 || size > 64 * 1024 * 1024)
            throw new ArgumentOutOfRangeException(nameof(size), "The scan range must fit within 64 MiB.");
        byte[] bytes = new byte[size];
        var regions = new List<(int Start, int End)>();
        ulong start = unchecked((ulong)address.ToInt64());
        int pageSize = Environment.SystemPageSize;

        bool ReadRegion(int offset, int count)
        {
            if (!ReadChunk(checked(start + (ulong)offset), bytes.AsSpan(offset, count)))
                return false;
            int end = offset + count;
            if (regions.Count > 0 && regions[^1].End == offset)
                regions[^1] = (regions[^1].Start, end);
            else
                regions.Add((offset, end));
            return true;
        }

        for (int offset = 0; offset < size; offset += ChunkSize)
        {
            int count = Math.Min(ChunkSize, size - offset);
            if (ReadRegion(offset, count))
                continue;
            // A module can include unmapped pages. Exclude those bytes from
            // matches while keeping the rest of the module eligible.
            int end = offset + count;
            for (int page = offset; page < end;)
            {
                int remaining = pageSize - (int)(checked(start + (ulong)page) % (ulong)pageSize);
                int length = Math.Min(remaining, end - page);
                if (length != count)
                    ReadRegion(page, length);
                page += length;
            }
        }
        return new ScanMemory(bytes, regions);
    }

    private bool ReadChunk(ulong address, Span<byte> destination)
    {
        protocol.WriteLine(JsonSerializer.Serialize(new { read = new { address, size = destination.Length, encoding = "base64" } }));
        using var reply = JsonDocument.Parse(Console.ReadLine() ?? throw new EndOfStreamException());
        if (!reply.RootElement.TryGetProperty("data", out var bytes))
            return false;
        if (bytes.ValueKind == JsonValueKind.String && bytes.TryGetBytesFromBase64(out var decoded)
            && decoded.Length == destination.Length)
        {
            decoded.AsSpan().CopyTo(destination);
            return true;
        }
        if (bytes.ValueKind != JsonValueKind.Array || bytes.GetArrayLength() != destination.Length)
            return false;
        int i = 0;
        foreach (var value in bytes.EnumerateArray())
            destination[i++] = value.GetByte();
        return true;
    }

    internal bool TryRead<T>(IntPtr address, out T value) where T : struct
    {
        value = default;
        if (RuntimeHelpers.IsReferenceOrContainsReferences<T>())
            return false;
        byte[]? bytes = Read(address, Unsafe.SizeOf<T>());
        return bytes is not null && MemoryMarshal.TryRead(bytes, out value);
    }
}

public static class ExtensionMethods
{
    public static ProcessModuleWow64Safe[] ModulesWow64Safe(this Process process) => GameMemory.For(process).Modules;
    public static ProcessModuleWow64Safe? MainModuleWow64Safe(this Process process) =>
        GameMemory.For(process).Modules.FirstOrDefault();
    public static bool Is64Bit(this Process process) => GameMemory.For(process).PointerSize == 8;
    public static byte[]? ReadBytes(this Process process, IntPtr address, int count) => GameMemory.For(process).Read(address, count);
    public static bool ReadBytes(this Process process, IntPtr address, int count, out byte[]? result) =>
        (result = process.ReadBytes(address, count)) is not null;
    public static bool ReadValue<T>(this Process process, IntPtr address, out T value) where T : struct =>
        GameMemory.For(process).TryRead(address, out value);
    public static T ReadValue<T>(this Process process, IntPtr address, T default_ = default) where T : struct =>
        process.ReadValue(address, out T value) ? value : default_;

    public static bool ReadPointer(this Process process, IntPtr address, out IntPtr pointer) =>
        TryReadPointer(process, address, process.Is64Bit(), out pointer);

    public static IntPtr ReadPointer(this Process process, IntPtr address, IntPtr default_ = default) =>
        process.ReadPointer(address, out IntPtr pointer) ? pointer : default_;

    internal static bool TryReadPointer(Process process, IntPtr address, bool wide, out IntPtr pointer)
    {
        byte[]? bytes = process.ReadBytes(address, wide ? 8 : 4);
        pointer = bytes is null ? IntPtr.Zero :
            wide ? new IntPtr(BitConverter.ToInt64(bytes)) : new IntPtr(BitConverter.ToUInt32(bytes));
        return bytes is not null;
    }

    public static string? ReadString(this Process process, IntPtr address, int count, string? default_ = null) =>
        process.ReadString(address, ReadStringType.AutoDetect, count, default_);

    public static bool ReadString(this Process process, IntPtr address, int count, out string? value) =>
        (value = process.ReadString(address, count)) is not null;

    public static bool ReadString(this Process process, IntPtr address, ReadStringType type, int count, out string? value) =>
        (value = process.ReadString(address, type, count)) is not null;

    public static string? ReadString(this Process process, IntPtr address, ReadStringType type, int count, string? default_ = null)
    {
        var bytes = process.ReadBytes(address, count);
        if (bytes is null)
            return default_;
        var encoding = type switch
        {
            ReadStringType.UTF16 => Encoding.Unicode,
            ReadStringType.ASCII => Encoding.ASCII,
            ReadStringType.AutoDetect when bytes.Length > 1 && bytes[1] == 0 => Encoding.Unicode,
            _ => Encoding.UTF8,
        };
        string text = encoding.GetString(bytes);
        int end = text.IndexOf('\0');
        return end < 0 ? text : text[..end];
    }
}

public sealed class DeepPointer
{
    public enum DerefType { Auto, Bit32, Bit64 }

    private readonly string? module;
    private readonly int baseOffset;
    private readonly IntPtr? absolute;
    private readonly int[] offsets;
    private readonly DerefType type;

    public DeepPointer(IntPtr absoluteBase, params int[] offsets) : this(absoluteBase, DerefType.Auto, offsets) { }
    public DeepPointer(IntPtr absoluteBase, DerefType type, params int[] offsets)
    { absolute = absoluteBase; this.type = type; this.offsets = offsets; }

    public DeepPointer(int baseOffset, params int[] offsets) : this("", baseOffset, DerefType.Auto, offsets) { }
    public DeepPointer(int baseOffset, DerefType type, params int[] offsets) : this("", baseOffset, type, offsets) { }
    public DeepPointer(string module, int baseOffset, params int[] offsets) : this(module, baseOffset, DerefType.Auto, offsets) { }
    public DeepPointer(string module, int baseOffset, DerefType type, params int[] offsets)
    { this.module = module; this.baseOffset = baseOffset; this.type = type; this.offsets = offsets; }

    public bool DerefOffsets(Process process, out IntPtr address)
    {
        address = IntPtr.Zero;
        if (absolute is { } start)
            address = start;
        else
        {
            var modules = process.ModulesWow64Safe();
            var image = string.IsNullOrEmpty(module) ? modules.FirstOrDefault() :
                modules.FirstOrDefault(candidate => string.Equals(candidate.ModuleName, module, StringComparison.OrdinalIgnoreCase));
            if (image is null)
                return false;
            address = image.BaseAddress + baseOffset;
        }
        bool wide = type == DerefType.Bit64 || (type == DerefType.Auto && process.Is64Bit());
        foreach (int offset in offsets)
        {
            if (!ExtensionMethods.TryReadPointer(process, address, wide, out var pointer) || pointer == IntPtr.Zero)
                return false;
            address = pointer + offset;
        }
        return true;
    }

    public bool Deref<T>(Process process, out T value) where T : struct
    {
        value = default;
        return DerefOffsets(process, out var address) && process.ReadValue(address, out value);
    }

    public T Deref<T>(Process process, T default_ = default) where T : struct =>
        Deref(process, out T value) ? value : default_;

    public byte[]? DerefBytes(Process process, int count) =>
        DerefOffsets(process, out var address) ? process.ReadBytes(address, count) : null;

    public bool DerefBytes(Process process, int count, out byte[]? value) =>
        (value = DerefBytes(process, count)) is not null;

    public string? DerefString(Process process, int count, string? default_ = null) =>
        DerefString(process, ReadStringType.AutoDetect, count, default_);

    public string? DerefString(Process process, ReadStringType type, int count, string? default_ = null) =>
        DerefOffsets(process, out var address) ? process.ReadString(address, type, count, default_) : default_;

    public bool DerefString(Process process, int count, out string? value) =>
        (value = DerefString(process, count)) is not null;

    public bool DerefString(Process process, ReadStringType type, int count, out string? value) =>
        (value = DerefString(process, type, count)) is not null;
}
