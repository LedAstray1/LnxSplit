using System.Diagnostics;
using System.Reflection;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Operations;

namespace LnxSplit.Asl;

public static class ScriptPaths
{
    [ThreadStatic] internal static string? WinePrefix;

    public static string? Resolve(string? path)
    {
        if (string.IsNullOrEmpty(path))
            return path;

        bool windowsPath = path.Contains('\\') || HasDrive(path);
        string normalized = path.Replace('\\', '/');
        if (HasDrive(normalized))
        {
            if (normalized.Length < 3 || normalized[2] != '/' || WinePrefix is not { } prefix)
                return path;
            char drive = char.ToLowerInvariant(normalized[0]);
            string root = Path.Combine(prefix, "dosdevices", $"{drive}:");
            if (!Directory.Exists(root) && drive == 'c')
                root = Path.Combine(prefix, "drive_c");
            if (!Directory.Exists(root))
                return path;
            // Canonicalize the relative portion before following a Wine drive
            // symlink, so a root-level ".." stays on the same drive.
            string relative = Path.GetFullPath("/" + normalized[3..]).TrimStart('/');
            normalized = Path.Combine(root, relative);
        }

        return windowsPath ? MatchExistingCase(normalized) : normalized;
    }

    // Used for lexical Path operations. Keep drive letters intact until a
    // script actually opens or checks the resulting path.
    public static string? Lexical(string? path) => path?.Replace('\\', '/');

    // A script can search a native module path for a Windows directory
    // separator and then slice the original path using the resulting index.
    public static string CompareWindowsPath(string value, string search) =>
        value.StartsWith('/') ? value.Replace('/', '\\').Replace(search, search, StringComparison.OrdinalIgnoreCase) : value;

    public static string ProcessName(Process process)
    {
        var module = LiveSplit.ComponentUtil.ExtensionMethods.MainModuleWow64Safe(process);
        if (module is null)
            return process.ProcessName;
        if (module.Name.Equals("dolphin-emu", StringComparison.OrdinalIgnoreCase))
            return "Dolphin";
        return module.Name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? module.Name[..^4] : module.Name;
    }

    public static Assembly LoadDependency(string path)
    {
        string resolved = Resolve(path)!;
        string name = Path.GetFileName(resolved);
        if ((name.Equals("emu-help-v2", StringComparison.OrdinalIgnoreCase) ||
            name.Equals("emu-help-v2.dll", StringComparison.OrdinalIgnoreCase)) && !File.Exists(resolved))
            return typeof(GCN).Assembly;
        return Assembly.Load(File.ReadAllBytes(resolved));
    }

    private static bool HasDrive(string path) => path.Length >= 2 && char.IsAsciiLetter(path[0]) && path[1] == ':';

    private static string MatchExistingCase(string path)
    {
        if (File.Exists(path) || Directory.Exists(path))
            return path;
        string current = path.StartsWith('/') ? "/" : ".";
        foreach (string component in path.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            string exact = Path.Combine(current, component);
            if (!File.Exists(exact) && !Directory.Exists(exact))
            {
                try
                {
                    string? match = Directory.EnumerateFileSystemEntries(current)
                        .FirstOrDefault(entry => string.Equals(Path.GetFileName(entry), component, StringComparison.OrdinalIgnoreCase));
                    if (match is not null)
                        exact = match;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            current = exact;
        }
        return current;
    }
}

internal sealed class ScriptPathAccess(SemanticModel model) : CSharpSyntaxRewriter
{
    private const string Helper = "global::LnxSplit.Asl.ScriptPaths.";

    private static ExpressionSyntax Wrap(string method, ExpressionSyntax value, ExpressionSyntax? option = null) =>
        SyntaxFactory.InvocationExpression(SyntaxFactory.ParseExpression(Helper + method),
            SyntaxFactory.ArgumentList(SyntaxFactory.SeparatedList(option is null
                ? new[] { SyntaxFactory.Argument(value.WithoutTrivia()) }
                : new[] { SyntaxFactory.Argument(value.WithoutTrivia()), SyntaxFactory.Argument(option.WithoutTrivia()) })))
            .WithTriviaFrom(value);

    private static string? TypeName(ITypeSymbol? type) => type?.ToDisplayString();

    public override SyntaxNode? VisitArgument(ArgumentSyntax node)
    {
        var visited = (ArgumentSyntax)base.VisitArgument(node)!;
        var target = node.Parent?.Parent;
        var (type, method) = target switch
        {
            InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax access } =>
                (TypeName(model.GetSymbolInfo(access.Expression).Symbol as ITypeSymbol ?? model.GetTypeInfo(access.Expression).Type),
                    access.Name.Identifier.ValueText),
            ObjectCreationExpressionSyntax creation =>
                (TypeName(model.GetSymbolInfo(creation.Type).Symbol as ITypeSymbol ?? model.GetTypeInfo(creation).Type), ".ctor"),
            _ => (null, null),
        };
        var parameter = (model.GetOperation(node) as IArgumentOperation)?.Parameter;
        if (parameter is null && target is not null && model.GetSymbolInfo(target).Symbol is IMethodSymbol selected &&
            node.Parent is ArgumentListSyntax arguments)
        {
            parameter = node.NameColon is { } name
                ? selected.Parameters.FirstOrDefault(item => item.Name == name.Name.Identifier.ValueText)
                : selected.Parameters.ElementAtOrDefault(arguments.Arguments.IndexOf(node));
        }
        bool pathParameter = parameter?.Type.SpecialType == SpecialType.System_String &&
            parameter.Name is "path" or "fileName" or "sourceFileName" or "destFileName" or
                "sourceDirName" or "destDirName" or "destinationBackupFileName" or "path1" or "path2" or "basePath" or "relativeTo";
        bool dynamicPath = parameter is null && model.GetTypeInfo(node.Expression).Type?.TypeKind == TypeKind.Dynamic &&
            node.Parent is ArgumentListSyntax args && args.Arguments[0] == node;
        if (!pathParameter && !dynamicPath)
            return visited;

        if (type is "System.IO.File" or "System.IO.Directory" or "System.IO.FileInfo" or "System.IO.DirectoryInfo"
            or "System.IO.FileStream" or "System.IO.StreamReader" or "System.IO.StreamWriter" or "System.IO.FileSystemWatcher")
            return visited.WithExpression(Wrap(nameof(ScriptPaths.Resolve), visited.Expression));
        if (type == "System.IO.Path" && method is "GetDirectoryName" or "GetFileName" or "GetFileNameWithoutExtension"
            or "GetExtension" or "ChangeExtension" or "HasExtension" or "GetPathRoot")
            return visited.WithExpression(Wrap(nameof(ScriptPaths.Lexical), visited.Expression));
        if (type == "System.IO.Path" && method is "GetFullPath" or "GetRelativePath")
            return visited.WithExpression(Wrap(nameof(ScriptPaths.Resolve), visited.Expression));
        return visited;
    }

    public override SyntaxNode? VisitAssignmentExpression(AssignmentExpressionSyntax node)
    {
        var visited = (AssignmentExpressionSyntax)base.VisitAssignmentExpression(node)!;
        if (node.IsKind(SyntaxKind.SimpleAssignmentExpression) &&
            model.GetSymbolInfo(node.Left).Symbol is IPropertySymbol { Name: "Path" } property &&
            TypeName(property.ContainingType) == "System.IO.FileSystemWatcher")
            return visited.WithRight(Wrap(nameof(ScriptPaths.Resolve), visited.Right));
        return visited;
    }

    public override SyntaxNode? VisitInvocationExpression(InvocationExpressionSyntax node)
    {
        if (model.GetSymbolInfo(node).Symbol is IMethodSymbol { Name: "Load" } load &&
            TypeName(load.ContainingType) == "System.Reflection.Assembly" &&
            node.ArgumentList.Arguments.Count == 1 &&
            node.ArgumentList.Arguments[0].Expression is InvocationExpressionSyntax read &&
            model.GetSymbolInfo(read).Symbol is IMethodSymbol { Name: "ReadAllBytes" } readBytes &&
            TypeName(readBytes.ContainingType) == "System.IO.File" &&
            read.ArgumentList.Arguments.Count == 1)
            return Wrap(nameof(ScriptPaths.LoadDependency), (ExpressionSyntax)Visit(read.ArgumentList.Arguments[0].Expression)!)
                .WithTriviaFrom(node);

        var visited = (InvocationExpressionSyntax)base.VisitInvocationExpression(node)!;
        if (node.Expression is not MemberAccessExpressionSyntax access ||
            visited.Expression is not MemberAccessExpressionSyntax updated ||
            model.GetTypeInfo(access.Expression).Type?.SpecialType != SpecialType.System_String ||
            access.Name.Identifier.ValueText is not ("IndexOf" or "LastIndexOf" or "StartsWith" or "EndsWith" or "Contains") ||
            node.ArgumentList.Arguments.FirstOrDefault()?.Expression is not { } search ||
            model.GetConstantValue(search) is not { HasValue: true, Value: string needle } ||
            !needle.Contains('\\'))
            return visited;
        return visited.WithExpression(updated.WithExpression(Wrap(nameof(ScriptPaths.CompareWindowsPath), updated.Expression,
            SyntaxFactory.LiteralExpression(SyntaxKind.StringLiteralExpression, SyntaxFactory.Literal(needle)))));
    }

    public override SyntaxNode? VisitMemberAccessExpression(MemberAccessExpressionSyntax node)
    {
        var visited = (MemberAccessExpressionSyntax)base.VisitMemberAccessExpression(node)!;
        if (node.Expression is IdentifierNameSyntax process && process.Identifier.ValueText is "game" or "memory" &&
            node.Name.Identifier.ValueText == "ProcessName" &&
            TypeName(model.GetTypeInfo(node.Expression).Type) == "System.Diagnostics.Process")
            return Wrap(nameof(ScriptPaths.ProcessName), visited.Expression).WithTriviaFrom(visited);
        return visited;
    }
}
