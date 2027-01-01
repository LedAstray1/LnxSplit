using System.Diagnostics;

namespace LiveSplit.ComponentUtil;

public abstract class MemoryWatcher
{
    public enum ReadFailAction { DontUpdate, SetZeroOrNull }

    protected DeepPointer? DeepPtr { get; set; }
    protected IntPtr Address { get; set; }
    public string? Name { get; set; }
    public bool Enabled { get; set; } = true;
    public object? Current { get; set; }
    public object? Old { get; set; }
    public bool Changed { get; protected set; }
    public TimeSpan? UpdateInterval { get; set; }
    public ReadFailAction FailAction { get; set; }
    private long? lastUpdate;
    private bool sampled;

    protected MemoryWatcher(DeepPointer pointer) => DeepPtr = pointer;
    protected MemoryWatcher(IntPtr address) => Address = address;

    public abstract bool Update(Process process);
    public virtual void Reset()
    {
        Current = Old = null;
        Changed = sampled = false;
        lastUpdate = null;
    }

    protected bool BeginUpdate()
    {
        Changed = false;
        if (!Enabled)
            return false;
        if (UpdateInterval is { } interval && lastUpdate is { } previous && Stopwatch.GetElapsedTime(previous) < interval)
            return false;
        lastUpdate = Stopwatch.GetTimestamp();
        return true;
    }

    protected bool CommitSample(bool read, object? value)
    {
        Old = Current;
        if (!read && FailAction == ReadFailAction.DontUpdate)
            return false;
        Current = value;
        Changed = sampled && !Equals(Old, Current);
        sampled = true;
        return Changed;
    }
}

public class MemoryWatcher<T> : MemoryWatcher where T : struct
{
    public new T Current { get => base.Current is T value ? value : default; set => base.Current = value; }
    public new T Old { get => base.Old is T value ? value : default; set => base.Old = value; }
    public delegate void DataChangedEventHandler(T old, T current);
    public event DataChangedEventHandler? OnChanged;

    public MemoryWatcher(DeepPointer pointer) : base(pointer) { }
    public MemoryWatcher(IntPtr address) : base(address) { }

    public override bool Update(Process process)
    {
        if (!BeginUpdate())
            return false;
        T value;
        bool read = DeepPtr is { } pointer ? pointer.Deref(process, out value) : process.ReadValue(Address, out value);
        if (!CommitSample(read, read ? value : default(T)))
            return false;
        OnChanged?.Invoke(Old, Current);
        return true;
    }
}

public class StringWatcher : MemoryWatcher
{
    public new string? Current { get => base.Current as string; set => base.Current = value; }
    public new string? Old { get => base.Old as string; set => base.Old = value; }
    public delegate void StringChangedEventHandler(string? old, string? current);
    public event StringChangedEventHandler? OnChanged;
    private readonly ReadStringType type;
    private readonly int length;

    public StringWatcher(DeepPointer pointer, int numBytes) : this(pointer, ReadStringType.AutoDetect, numBytes) { }
    public StringWatcher(IntPtr address, int numBytes) : this(address, ReadStringType.AutoDetect, numBytes) { }
    public StringWatcher(DeepPointer pointer, ReadStringType type, int numBytes) : base(pointer)
    { this.type = type; length = numBytes; }
    public StringWatcher(IntPtr address, ReadStringType type, int numBytes) : base(address)
    { this.type = type; length = numBytes; }

    public override bool Update(Process process)
    {
        if (!BeginUpdate())
            return false;
        string? value = DeepPtr is { } pointer ? pointer.DerefString(process, type, length) :
            process.ReadString(Address, type, length);
        if (!CommitSample(value is not null, value))
            return false;
        OnChanged?.Invoke(Old, Current);
        return true;
    }
}

public class MemoryWatcherList : List<MemoryWatcher>
{
    public delegate void MemoryWatcherDataChangedEventHandler(MemoryWatcher watcher);
    public event MemoryWatcherDataChangedEventHandler? OnWatcherDataChanged;
    public MemoryWatcher this[string name] => this.First(watcher => watcher.Name == name);

    public void UpdateAll(Process process)
    {
        var onChanged = OnWatcherDataChanged;
        var changed = onChanged is null ? null : new List<MemoryWatcher>();
        foreach (var watcher in this)
            if (watcher.Update(process))
                changed?.Add(watcher);
        if (changed is not null)
            foreach (var watcher in changed)
                onChanged!(watcher);
    }

    public void ResetAll()
    {
        foreach (var watcher in this)
            watcher.Reset();
    }
}
