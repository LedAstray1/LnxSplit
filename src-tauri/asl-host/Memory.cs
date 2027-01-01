using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace LiveSplit.ComponentUtil;

public sealed record ProcessModuleWow64Safe(string Name, string FileName,
    [property: JsonPropertyName("baseAddress")] ulong Address, ulong MemorySize, ulong EntryPoint = 0)
{
    private ModuleVersionInfo? versionInfo;
    public string ModuleName => Name;
    [JsonIgnore]
    public IntPtr BaseAddress => unchecked((IntPtr)(long)Address);
    [JsonIgnore]
    public IntPtr EntryPointAddress => unchecked((IntPtr)(long)EntryPoint);
    public int ModuleMemorySize => (int)Math.Min(MemorySize, (ulong)int.MaxValue);
    [JsonIgnore]
    public ModuleVersionInfo FileVersionInfo => versionInfo ??= ModuleVersionInfo.Read(FileName);
    public override string ToString() => ModuleName;
}

public enum ReadStringType { AutoDetect, ASCII, UTF8, UTF16 }

// Use the read-only handle opened by LnxSplit for this game. The worker never
// receives the application's Linux memory-reading capability.
internal sealed class GameMemory(TextWriter protocol, int pid, int pointerSize, ProcessModuleWow64Safe[] modules)
{
    private const int ChunkSize = 64 * 1024;
    private static readonly JsonSerializerOptions ProtocolOptions = new(JsonSerializerDefaults.Web);
    private static readonly ConcurrentDictionary<Type, Func<GameMemory, IntPtr, object?>> Readers = new();
    [ThreadStatic] internal static GameMemory? Current;
    private readonly int processId = pid;
    internal ProcessModuleWow64Safe[] Modules => modules;
    internal int PointerSize => pointerSize;
    internal static GameMemory ForAttachedGame() =>
        Current ?? throw new InvalidOperationException("No game process is attached");

    internal HostMemoryPage[] ReadPages()
    {
        protocol.WriteLine("{\"memoryPages\":true}");
        using var reply = JsonDocument.Parse(Console.ReadLine() ?? throw new EndOfStreamException());
        if (!reply.RootElement.TryGetProperty("pages", out var pages))
            throw new IOException("Could not read game memory mappings.");
        return pages.Deserialize<HostMemoryPage[]>(ProtocolOptions)!;
    }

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
        if (PointerSize == 4 && (typeof(T) == typeof(IntPtr) || typeof(T) == typeof(UIntPtr)))
        {
            byte[]? pointer = Read(address, 4);
            if (pointer is null)
                return false;
            uint raw = BitConverter.ToUInt32(pointer);
            object nativePointer = typeof(T) == typeof(IntPtr) ? (object)new IntPtr(raw) : new UIntPtr(raw);
            value = (T)nativePointer;
            return true;
        }
        byte[]? bytes = Read(address, Unsafe.SizeOf<T>());
        return bytes is not null && MemoryMarshal.TryRead(bytes, out value);
    }

    internal bool TryRead(IntPtr address, Type type, out object? value)
    {
        value = null;
        if (!type.IsValueType || type == typeof(void) || type.IsByRefLike ||
            type.ContainsGenericParameters || Nullable.GetUnderlyingType(type) is not null)
            return false;
        var reader = Readers.GetOrAdd(type, static item => typeof(GameMemory)
            .GetMethod(nameof(ReadBoxed), BindingFlags.Static | BindingFlags.NonPublic)!
            .MakeGenericMethod(item).CreateDelegate<Func<GameMemory, IntPtr, object?>>());
        value = reader(this, address);
        return value is not null;
    }

    private static object? ReadBoxed<T>(GameMemory memory, IntPtr address) where T : struct =>
        memory.TryRead(address, out T value) ? value : null;
}

public static class ExtensionMethods
{
    public static IEnumerable<MemoryBasicInformation> MemoryPages(this Process process, bool all = false)
    {
        foreach (var page in GameMemory.For(process).ReadPages())
        {
            var info = page.Describe();
            if (info.State == MemPageState.MEM_COMMIT && (all || info.Type == MemPageType.MEM_PRIVATE))
                yield return info;
        }
    }

    public static ProcessModuleWow64Safe[] ModulesWow64Safe(this Process process) => GameMemory.For(process).Modules;
    public static ProcessModuleWow64Safe? MainModuleWow64Safe(this Process process) =>
        GameMemory.For(process).Modules.FirstOrDefault();
    public static bool Is64Bit(this Process process) => GameMemory.For(process).PointerSize == 8;
    public static byte[]? ReadBytes(this Process process, IntPtr address, int count) => GameMemory.For(process).Read(address, count);
    public static bool ReadBytes(this Process process, IntPtr address, int count, out byte[]? result) =>
        (result = process.ReadBytes(address, count)) is not null;
    public static bool ReadValue<T>(this Process process, IntPtr address, out T value) where T : struct =>
        GameMemory.For(process).TryRead(address, out value);
    public static bool ReadValue(this Process process, IntPtr address, Type type, out object? value) =>
        GameMemory.For(process).TryRead(address, type, out value);
    public static T ReadValue<T>(this Process process, IntPtr address, T default_ = default) where T : struct =>
        process.ReadValue(address, out T value) ? value : default_;

    public static bool ReadPointer(this Process process, IntPtr address, out IntPtr pointer) =>
        TryReadPointer(process, address, process.Is64Bit(), out pointer);

    public static bool ReadPointer(this Process process, IntPtr address, bool is64Bit, out IntPtr pointer) =>
        TryReadPointer(process, address, is64Bit, out pointer);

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

    public static bool ReadString(this Process process, IntPtr address, StringBuilder buffer) =>
        process.ReadString(address, ReadStringType.AutoDetect, buffer);

    public static bool ReadString(this Process process, IntPtr address, ReadStringType type, StringBuilder buffer)
    {
        if (process.ReadString(address, type, buffer.Capacity) is not { } value)
            return false;
        buffer.Append(value);
        return true;
    }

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

    public static float ToFloatBits(this uint value) => BitConverter.UInt32BitsToSingle(value);
    public static uint ToUInt32Bits(this float value) => BitConverter.SingleToUInt32Bits(value);
    public static bool BitEquals(this float value, float other) => value.ToUInt32Bits() == other.ToUInt32Bits();
}

[StructLayout(LayoutKind.Sequential)]
public struct Vector3f(float x, float y, float z)
{
    public float X { get; set; } = x;
    public float Y { get; set; } = y;
    public float Z { get; set; } = z;
    public readonly int IX => (int)X;
    public readonly int IY => (int)Y;
    public readonly int IZ => (int)Z;
    public readonly float Distance(Vector3f other) =>
        System.Numerics.Vector3.Distance(new(X, Y, Z), new(other.X, other.Y, other.Z));
    public readonly float DistanceXY(Vector3f other) =>
        System.Numerics.Vector2.Distance(new(X, Y), new(other.X, other.Y));
    public readonly bool BitEqualsXY(Vector3f other) => X.BitEquals(other.X) && Y.BitEquals(other.Y);
    public readonly bool BitEquals(Vector3f other) => BitEqualsXY(other) && Z.BitEquals(other.Z);
    public override readonly string ToString() => $"({X}, {Y}, {Z})";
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

    public bool DerefString(Process process, StringBuilder buffer) =>
        DerefString(process, ReadStringType.AutoDetect, buffer);

    public bool DerefString(Process process, ReadStringType type, StringBuilder buffer) =>
        DerefOffsets(process, out var address) && process.ReadString(address, type, buffer);
}
