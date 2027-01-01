using System.Buffers.Binary;
using System.Diagnostics;
using System.Reflection.PortableExecutable;
using System.Text;

namespace LiveSplit.ComponentUtil;

public sealed record ModuleVersionInfo(string? ProductName, int FileMajorPart, int FileMinorPart, int FileBuildPart, int FilePrivatePart)
{
    public string FileVersion => $"{FileMajorPart}.{FileMinorPart}.{FileBuildPart}.{FilePrivatePart}";

    internal static ModuleVersionInfo Read(string path)
    {
        try
        {
            using var file = File.OpenRead(path);
            using var image = new PEReader(file);
            if (ReadWindowsResource(image) is { } windows)
                return windows;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or BadImageFormatException or ArgumentException)
        {
            // ELF modules and files that have been replaced may have no PE metadata.
        }

        try
        {
            var version = FileVersionInfo.GetVersionInfo(path);
            return new(version.ProductName, version.FileMajorPart, version.FileMinorPart, version.FileBuildPart, version.FilePrivatePart);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return new(null, 0, 0, 0, 0);
        }
    }

    private static ModuleVersionInfo? ReadWindowsResource(PEReader image)
    {
        const int VersionResourceType = 16;
        const int DirectoryFlag = int.MinValue;
        if (image.PEHeaders.PEHeader is not { } header)
            return null;
        var table = header.ResourceTableDirectory;
        if (table.RelativeVirtualAddress <= 0 || table.Size is < 16 or > 1024 * 1024)
            return null;
        var section = image.GetSectionData(table.RelativeVirtualAddress);
        ReadOnlySpan<byte> resources = section.GetContent(0, Math.Min(table.Size, section.Length)).AsSpan();
        if (ResourceEntry(resources, 0, VersionResourceType) is not { } type || (type & DirectoryFlag) == 0 ||
            ResourceEntry(resources, type & int.MaxValue, null) is not { } name || (name & DirectoryFlag) == 0 ||
            ResourceEntry(resources, name & int.MaxValue, null) is not { } dataEntry || dataEntry < 0 ||
            dataEntry > resources.Length - 16)
            return null;

        int rva = BinaryPrimitives.ReadInt32LittleEndian(resources[dataEntry..]);
        int size = BinaryPrimitives.ReadInt32LittleEndian(resources[(dataEntry + 4)..]);
        if (rva <= 0 || size is < 52 or > 1024 * 1024)
            return null;
        var versionSection = image.GetSectionData(rva);
        if (versionSection.Length < size)
            return null;
        var version = versionSection.GetContent(0, size).AsSpan();
        if (ReadBlock(version, 0, version.Length) is not { } root || root.Key != "VS_VERSION_INFO" ||
            root.ValueSize < 52 || BinaryPrimitives.ReadUInt32LittleEndian(version[root.Value..]) != 0xFEEF04BD)
            return null;

        uint high = BinaryPrimitives.ReadUInt32LittleEndian(version[(root.Value + 8)..]);
        uint low = BinaryPrimitives.ReadUInt32LittleEndian(version[(root.Value + 12)..]);
        return new(ReadProductName(version, root), (int)(high >> 16), (int)(high & 0xffff),
            (int)(low >> 16), (int)(low & 0xffff));
    }

    private static int? ResourceEntry(ReadOnlySpan<byte> resources, int directory, int? id)
    {
        if (directory > resources.Length - 16)
            return null;
        int count = Word(resources, directory + 12) + Word(resources, directory + 14);
        int entries = directory + 16;
        if (count > (resources.Length - entries) / 8)
            return null;
        for (int i = 0; i < count; i++)
        {
            int offset = entries + i * 8;
            if (id is null || BinaryPrimitives.ReadInt32LittleEndian(resources[offset..]) == id.Value)
                return BinaryPrimitives.ReadInt32LittleEndian(resources[(offset + 4)..]);
        }
        return null;
    }

    private readonly record struct VersionBlock(string Key, int End, int Value, int ValueSize, int Children);

    private static int Word(ReadOnlySpan<byte> bytes, int offset) => BinaryPrimitives.ReadUInt16LittleEndian(bytes[offset..]);
    private static int Align(int offset) => (offset + 3) & ~3;

    private static VersionBlock? ReadBlock(ReadOnlySpan<byte> bytes, int start, int limit)
    {
        if (start > limit - 6)
            return null;
        int end = start + Word(bytes, start);
        if (end <= start + 6 || end > limit)
            return null;
        int keyEnd = start + 6;
        while (keyEnd <= end - 2 && Word(bytes, keyEnd) != 0)
            keyEnd += 2;
        if (keyEnd > end - 2)
            return null;
        string key = Encoding.Unicode.GetString(bytes[(start + 6)..keyEnd]);
        int value = Align(keyEnd + 2);
        int size = Word(bytes, start + 2) * (Word(bytes, start + 4) == 1 ? 2 : 1);
        if (size != 0 && (value > end || size > end - value))
            return null;
        return new VersionBlock(key, end, value, size, Align(value + size));
    }

    private static string? ReadProductName(ReadOnlySpan<byte> version, VersionBlock root)
    {
        for (int offset = root.Children; ReadBlock(version, offset, root.End) is { } group; offset = Align(group.End))
        {
            if (group.Key != "StringFileInfo")
                continue;
            for (int row = group.Children; ReadBlock(version, row, group.End) is { } language; row = Align(language.End))
            {
                for (int field = language.Children; ReadBlock(version, field, language.End) is { } item; field = Align(item.End))
                {
                    if (item.Key == "ProductName" && item.ValueSize > 0)
                        return Encoding.Unicode.GetString(version.Slice(item.Value, item.ValueSize)).TrimEnd('\0');
                }
            }
        }
        return null;
    }
}
