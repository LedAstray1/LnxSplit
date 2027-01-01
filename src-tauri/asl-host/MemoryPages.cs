namespace LiveSplit.ComponentUtil;

public enum MemPageState : uint { MEM_COMMIT = 0x1000, MEM_RESERVE = 0x2000, MEM_FREE = 0x10000 }
public enum MemPageType : uint { MEM_PRIVATE = 0x20000, MEM_MAPPED = 0x40000, MEM_IMAGE = 0x1000000 }

[Flags]
public enum MemPageProtect : uint
{
    PAGE_NOACCESS = 1, PAGE_READONLY = 2, PAGE_READWRITE = 4, PAGE_WRITECOPY = 8,
    PAGE_EXECUTE = 0x10, PAGE_EXECUTE_READ = 0x20, PAGE_EXECUTE_READWRITE = 0x40,
    PAGE_EXECUTE_WRITECOPY = 0x80, PAGE_GUARD = 0x100, PAGE_NOCACHE = 0x200, PAGE_WRITECOMBINE = 0x400,
}

public struct MemoryBasicInformation
{
    public IntPtr BaseAddress;
    public IntPtr AllocationBase;
    public MemPageProtect AllocationProtect;
    public UIntPtr RegionSize;
    public MemPageState State;
    public MemPageProtect Protect;
    public MemPageType Type;
}

internal sealed record HostMemoryPage(ulong BaseAddress, ulong RegionSize, ulong FileOffset, string Permissions, string Path)
{
    internal bool Readable => Permissions[0] == 'r';
    internal bool Shared => Permissions[3] == 's';
    private bool Writable => Permissions[1] == 'w';
    private bool Executable => Permissions[2] == 'x';

    internal MemoryBasicInformation Describe()
    {
        var protect = (Readable, Writable, Executable) switch
        {
            (_, true, true) => MemPageProtect.PAGE_EXECUTE_READWRITE,
            (true, false, true) => MemPageProtect.PAGE_EXECUTE_READ,
            (false, false, true) => MemPageProtect.PAGE_EXECUTE,
            (_, true, false) => MemPageProtect.PAGE_READWRITE,
            (true, false, false) => MemPageProtect.PAGE_READONLY,
            _ => MemPageProtect.PAGE_NOACCESS,
        };
        string name = System.IO.Path.GetFileName(Path);
        bool fileBacked = Path.StartsWith('/');
        bool image = fileBacked && (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
            name.EndsWith(".dll", StringComparison.OrdinalIgnoreCase) || name.EndsWith(".so", StringComparison.Ordinal) ||
            name.Contains(".so.", StringComparison.Ordinal));
        return new MemoryBasicInformation {
            BaseAddress = new IntPtr(unchecked((long)BaseAddress)),
            AllocationBase = new IntPtr(unchecked((long)(fileBacked && BaseAddress >= FileOffset ? BaseAddress - FileOffset : BaseAddress))),
            RegionSize = new UIntPtr(RegionSize),
            State = protect == MemPageProtect.PAGE_NOACCESS ? MemPageState.MEM_RESERVE : MemPageState.MEM_COMMIT,
            AllocationProtect = protect,
            Protect = protect,
            Type = image ? MemPageType.MEM_IMAGE : fileBacked || Shared ? MemPageType.MEM_MAPPED : MemPageType.MEM_PRIVATE,
        };
    }
}
