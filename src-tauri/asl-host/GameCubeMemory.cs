using LiveSplit.ComponentUtil;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;

// The emu-help v2 scripts resolve this type by its unqualified CLR name.
public sealed class GCN : IDisposable
{
    private const uint Mem1Size = 24 * 1024 * 1024;
    private readonly Dictionary<string, GameCubeWatch> watches = new(StringComparer.Ordinal);
    private GameMemory? attached;
    private ulong? baseAddress;
    private bool disposed;

    public GCN(bool useLiveSplitTimers) { }

    public Func<dynamic, bool>? Load { get; set; }
    public GameCubeWatch this[string name] => watches[name];

    public GameCubeWatch MakeString(string name, int length, uint address)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(length);
        return Register(name, address, length, bytes => {
            int end = Array.IndexOf(bytes, (byte)0);
            return Encoding.UTF8.GetString(bytes, 0, end < 0 ? bytes.Length : end);
        });
    }

    public GameCubeWatch Make<T>(string name, uint address) where T : unmanaged
    {
        if (!typeof(T).IsPrimitive || typeof(T) == typeof(IntPtr) || typeof(T) == typeof(UIntPtr))
            throw new NotSupportedException($"GameCube memory values of type {typeof(T).Name} are unsupported.");
        return Register(name, address, Unsafe.SizeOf<T>(), bytes => {
            if (BitConverter.IsLittleEndian)
                Array.Reverse(bytes);
            return MemoryMarshal.Read<T>(bytes);
        });
    }

    public bool Update()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        var memory = GameMemory.ForAttachedGame();
        if (!ReferenceEquals(attached, memory))
        {
            baseAddress = null;
            watches.Clear();
            if (Load?.Invoke(this) is not true)
                return false;
            attached = memory;
        }

        if (baseAddress is null)
        {
            var mem1 = memory.ReadPages().FirstOrDefault(page => page.Readable && page.Shared &&
                page.FileOffset == 0 && page.RegionSize >= Mem1Size &&
                System.IO.Path.GetFileName(page.Path).StartsWith("dolphin-emu.", StringComparison.Ordinal));
            baseAddress = mem1?.BaseAddress ??
                throw new InvalidOperationException("Waiting for the native Dolphin GameCube memory mapping.");
        }

        foreach (var watch in watches.Values)
        {
            byte[]? bytes = memory.Read(new IntPtr(unchecked((long)(baseAddress.Value + watch.Offset))), watch.Size);
            if (bytes is null)
            {
                baseAddress = null;
                throw new IOException("Could not read Dolphin GameCube memory.");
            }
            watch.Sample(bytes);
        }
        return true;
    }

    public void Dispose()
    {
        disposed = true;
        Load = null;
        attached = null;
        baseAddress = null;
        watches.Clear();
    }

    private GameCubeWatch Register(string name, uint address, int size, Func<byte[], object> decode)
    {
        uint offset = address & 0x3fff_ffff;
        if ((ulong)offset + (uint)size > Mem1Size)
            throw new ArgumentOutOfRangeException(nameof(address), "The address is outside GameCube MEM1.");
        var watch = new GameCubeWatch(offset, size, decode);
        watches.Add(name, watch);
        return watch;
    }
}

public sealed class GameCubeWatch
{
    private readonly Func<byte[], object> decode;
    internal uint Offset { get; }
    internal int Size { get; }
    public object? Current { get; private set; }
    public object? Old { get; private set; }
    public bool Changed { get; private set; }

    internal GameCubeWatch(uint offset, int size, Func<byte[], object> decode) =>
        (Offset, Size, this.decode) = (offset, size, decode);

    internal void Sample(byte[] bytes)
    {
        object value = decode(bytes);
        Changed = Current is not null && !Current.Equals(value);
        Old = Current ?? value;
        Current = value;
    }
}
