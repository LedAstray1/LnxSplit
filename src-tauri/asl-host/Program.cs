using System.Diagnostics;
using System.Dynamic;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows.Forms;
using LiveSplit.ComponentUtil;
using LiveSplit.Model;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace LnxSplit.Asl;

internal static class Program
{
    private static void Main()
    {
        TextWriter protocol = Console.Out;
        Console.SetOut(Console.Error);
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        Script? script = null;
        while (Console.ReadLine() is { } line)
        {
            object reply;
            try
            {
                using var request = JsonDocument.Parse(line);
                var input = request.RootElement;
                switch (input.GetProperty("command").GetString())
                {
                    case "check":
                        Script.Check(input.GetProperty("source").GetString()!);
                        reply = new { compiled = true };
                        break;
                    case "load":
                        script = new Script(input.GetProperty("source").GetString()!,
                            input.GetProperty("settings").Deserialize<Dictionary<string, bool>>(options)!,
                            input.TryGetProperty("timer", out var initialTimer) ? initialTimer : default, protocol);
                        reply = new {
                            states = script.States, settings = script.Settings.Items, refreshRate = script.RefreshRate,
                            notice = MessageBox.TakeNotice(), commands = script.TakeCommands(),
                        };
                        break;
                    case "shutdown":
                        script?.Close();
                        protocol.WriteLine("{}");
                        return;
                    default:
                        reply = (script ?? throw new InvalidOperationException("No script loaded")).Update(input);
                        break;
                }
            }
            catch (Exception error)
            {
                reply = new { error = error is TargetInvocationException { InnerException: { } inner } ? inner.Message : error.Message };
            }
            protocol.WriteLine(JsonSerializer.Serialize(reply, options));
        }
    }
}

internal sealed record Field(string Name, string Kind, string? Module, List<long> Offsets);
internal sealed record State(string Process, string? Version, List<Field> Fields);
internal sealed class ActionException(string name, Exception cause)
    : Exception($"ASL {name}: {cause.Message}", cause);
internal sealed record ActionBody(string Name, int Line, string Code)
{
    internal bool HasCode => SyntaxFactory.ParseTokens(Code).Any(token => !token.IsKind(SyntaxKind.EndOfFileToken));
}

internal sealed class Envelope(string source)
{
    private readonly SourceText text = SourceText.From(source);
    private readonly SyntaxToken[] tokens = SyntaxFactory.ParseTokens(source).ToArray();
    private int index;
    private SyntaxToken Next() => tokens[index].IsKind(SyntaxKind.EndOfFileToken)
        ? throw new FormatException("Unexpected end of ASL script") : tokens[index++];
    private bool Take(SyntaxKind kind)
    {
        if (!tokens[index].IsKind(kind))
            return false;
        index++;
        return true;
    }
    private SyntaxToken Require(SyntaxKind kind)
    {
        var token = Next();
        return token.IsKind(kind) ? token : throw Error(token, $"Expected {kind}");
    }
    private int Line(SyntaxToken token) => text.Lines.GetLinePosition(token.SpanStart).Line + 1;
    private FormatException Error(SyntaxToken token, string message) =>
        new($"Line {Line(token)}: {message} near '{token.Text}'");

    public (List<State> States, List<ActionBody> Actions) Parse()
    {
        var states = new List<State>();
        var actions = new List<ActionBody>();
        while (!tokens[index].IsKind(SyntaxKind.EndOfFileToken))
        {
            var name = Require(SyntaxKind.IdentifierToken);
            if (name.ValueText == "state")
                states.Add(ReadState());
            else
                actions.Add(ReadAction(name));
        }
        return (states, actions);
    }

    private State ReadState()
    {
        Require(SyntaxKind.OpenParenToken);
        string process = Require(SyntaxKind.StringLiteralToken).ValueText;
        if (process.Length == 0 || process.IndexOfAny(['/', '\\', '\0']) != -1)
            throw new FormatException("Invalid ASL process name");
        string? version = Take(SyntaxKind.CommaToken) ? Require(SyntaxKind.StringLiteralToken).ValueText : null;
        Require(SyntaxKind.CloseParenToken);
        Require(SyntaxKind.OpenBraceToken);
        var fields = new List<Field>();
        while (!Take(SyntaxKind.CloseBraceToken))
        {
            if (Take(SyntaxKind.SemicolonToken))
                continue;
            var kind = Next();
            string name = Require(SyntaxKind.IdentifierToken).ValueText;
            Require(SyntaxKind.ColonToken);
            string? module = null;
            if (tokens[index].IsKind(SyntaxKind.StringLiteralToken))
            {
                module = Next().ValueText;
                Require(SyntaxKind.CommaToken);
            }
            var offsets = new List<long>();
            do
            {
                bool negative = Take(SyntaxKind.MinusToken);
                if (!negative)
                    Take(SyntaxKind.PlusToken);
                var offset = Require(SyntaxKind.NumericLiteralToken);
                long value = offset.Value switch
                {
                    int i => i,
                    uint i => unchecked((int)i),
                    long i => i,
                    _ => throw Error(offset, "Expected an integer pointer offset")
                };
                offsets.Add(negative ? checked(-value) : value);
            }
            while (Take(SyntaxKind.CommaToken));
            if (!tokens[index].IsKind(SyntaxKind.CloseBraceToken))
                Require(SyntaxKind.SemicolonToken);
            fields.Add(new Field(name, kind.ValueText, module, offsets));
        }
        return new State(process, version, fields);
    }

    private ActionBody ReadAction(SyntaxToken name)
    {
        var open = Require(SyntaxKind.OpenBraceToken);
        int depth = 1;
        while (true)
        {
            var token = Next();
            if (token.IsKind(SyntaxKind.OpenBraceToken))
                depth++;
            else if (token.IsKind(SyntaxKind.CloseBraceToken) && --depth == 0)
                return new ActionBody(name.ValueText, Line(open),
                    source[open.Span.End..token.SpanStart]);
        }
    }
}

public abstract class CompiledAction
{
    public string version = "";
    public double refreshRate = 60;
    protected static void print(object? value) => Console.Error.WriteLine(value);
    public abstract object? Execute(LiveSplitState timer, dynamic old, dynamic current, dynamic vars, Process? game, AslSettings settings);
}

internal sealed class ProcessModuleAccess : CSharpSyntaxRewriter
{
    public override SyntaxNode? VisitMemberAccessExpression(MemberAccessExpressionSyntax node)
    {
        if (node.Name.Identifier.ValueText == "MainModule" &&
            node.Expression is IdentifierNameSyntax process && process.Identifier.ValueText is "game" or "memory")
        {
            // Process.MainModule is the Linux loader for some Wine processes.
            // Scripts ask for the game image identified by the native bridge.
            var access = node.WithName(SyntaxFactory.IdentifierName(nameof(ExtensionMethods.MainModuleWow64Safe)));
            return SyntaxFactory.InvocationExpression(access.WithoutTrivia()).WithTriviaFrom(node);
        }
        return base.VisitMemberAccessExpression(node);
    }
}

internal sealed class Script
{
    private static readonly CSharpParseOptions ParseOptions = new(LanguageVersion.Latest);
    private static readonly Lazy<MetadataReference[]> References = new(() =>
        ((string)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES")!)
        .Split(Path.PathSeparator).Append(typeof(CompiledAction).Assembly.Location).Distinct()
        .Select(path => MetadataReference.CreateFromFile(path)).ToArray());
    private static readonly JsonSerializerOptions FloatOptions = new()
    {
        NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals,
    };
    private readonly Dictionary<string, CompiledAction> actions = new(StringComparer.Ordinal);
    private readonly ExpandoObject variables = new();
    private readonly LiveSplitState timer = new();
    private readonly TextWriter protocol;
    private readonly bool usesGameTime;
    private Process? process;
    private ExpandoObject current = new();
    private ExpandoObject old = new();
    private int? stateIndex;
    private string version = "";
    public double RefreshRate { get; private set; } = 60;
    public List<State> States { get; }
    public AslSettings Settings { get; }

    public Script(string source, Dictionary<string, bool> overrides, JsonElement initialTimer, TextWriter protocol)
    {
        this.protocol = protocol;
        var envelope = new Envelope(source).Parse();
        States = envelope.States;
        Settings = new AslSettings(overrides);
        var assembly = Assembly.Load(Compile(envelope.Actions));
        for (int index = 0; index < envelope.Actions.Count; index++)
            actions[envelope.Actions[index].Name] =
                (CompiledAction)Activator.CreateInstance(assembly.GetType($"Action_{index}")!)!;
        var activeBodies = envelope.Actions.GroupBy(body => body.Name).Select(group => group.Last()).ToArray();
        Settings.ConfigureActions(activeBodies);
        usesGameTime = activeBodies.Any(action => action.HasCode && action.Name is ("isLoading" or "gameTime"));
        if (initialTimer.ValueKind == JsonValueKind.Object)
            timer.Refresh(initialTimer);
        Call("startup");
    }

    internal static void Check(string source) => Compile(new Envelope(source).Parse().Actions);

    internal List<TimerCommand> TakeCommands() => timer.Drain();

    private static byte[] Compile(List<ActionBody> bodies)
    {
        var trees = bodies.Select((body, index) =>
        {
            if (body.Name is not ("startup" or "shutdown" or "init" or "exit" or "update" or "start" or "split" or "reset"
                or "isLoading" or "gameTime" or "onStart" or "onSplit" or "onReset"))
                throw new FormatException($"Line {body.Line}: unknown ASL action {body.Name}");
            var source = $$"""
                using System;
                using System.Buffers;
                using System.Collections;
                using System.Collections.Generic;
                using System.Diagnostics;
                using System.Dynamic;
                using System.IO;
                using System.Linq;
                using System.Reflection;
                using System.Text;
                using System.Text.Json;
                using System.Text.Json.Nodes;
                using System.Text.RegularExpressions;
                using System.Threading;
                using System.Windows.Forms;
                using LiveSplit.Options;
                using LiveSplit.ComponentUtil;
                using LiveSplit.Model;
                using LnxSplit.Asl;

                public sealed class Action_{{index}} : CompiledAction
                {
                    public override object Execute(LiveSplitState timer, dynamic old, dynamic current, dynamic vars, Process game, AslSettings settings)
                    {
                        var modules = game?.ModulesWow64Safe();
                        var memory = game;
                        #line {{body.Line}} "script.asl"
                        {{body.Code}};
                        #line default
                        return null;
                    }
                }
                """;
            var tree = CSharpSyntaxTree.ParseText(source, ParseOptions);
            // ASL permits a bare return from an action. Leave the returns of nested
            // C# functions and delegates to Roslyn.
            var root = tree.GetRoot();
            var bareReturns = root.DescendantNodes().OfType<ReturnStatementSyntax>()
                .Where(node => node.Expression is null && !node.Ancestors().TakeWhile(parent => parent is not MethodDeclarationSyntax)
                    .Any(parent => parent is AnonymousFunctionExpressionSyntax or LocalFunctionStatementSyntax));
            root = root.ReplaceNodes(bareReturns,
                (node, _) => node.WithExpression(SyntaxFactory.LiteralExpression(SyntaxKind.NullLiteralExpression)));
            return tree.WithRootAndOptions(new ProcessModuleAccess().Visit(root)!, ParseOptions);
        });
        var compilation = CSharpCompilation.Create("ASL_" + Guid.NewGuid().ToString("N"), trees, References.Value,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, allowUnsafe: true));
        var pathAwareTrees = compilation.SyntaxTrees.Select(tree =>
        {
            var rewritten = new ScriptPathAccess(compilation.GetSemanticModel(tree)).Visit(tree.GetRoot());
            return tree.WithRootAndOptions(rewritten!, ParseOptions);
        }).ToArray();
        compilation = compilation.RemoveAllSyntaxTrees().AddSyntaxTrees(pathAwareTrees);
        using var image = new MemoryStream();
        var result = compilation.Emit(image);
        if (!result.Success)
            throw new FormatException(string.Join("\n", result.Diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error).Take(12)));
        return image.ToArray();
    }

    private object? Call(string name)
    {
        if (!actions.TryGetValue(name, out var action))
            return null;
        action.version = version;
        action.refreshRate = RefreshRate;
        try
        {
            object? result = action.Execute(timer, old, current, variables, process, Settings);
            version = action.version;
            if (double.IsFinite(action.refreshRate))
                RefreshRate = Math.Clamp(action.refreshRate, 1, 300);
            return result;
        }
        catch (Exception error)
        {
            throw new ActionException(name, error);
        }
    }

    public object Update(JsonElement input)
    {
        var command = input.GetProperty("command").GetString();
        try
        {
            RunCommand(input, command);
            return new { version, refreshRate = RefreshRate, notice = MessageBox.TakeNotice(), commands = timer.Drain() };
        }
        catch (ActionException error) when (command is "init" or "tick")
        {
            // A script can queue timer commands before throwing. Drop them
            // with this sample so they cannot leak into the next update.
            timer.Drain();
            MessageBox.TakeNotice();
            return new { version, refreshRate = RefreshRate, actionError = error.Message, commands = Array.Empty<TimerCommand>() };
        }
    }

    private void RunCommand(JsonElement input, string? command)
    {
        if (input.GetProperty("timer") is { ValueKind: JsonValueKind.Object } timerState)
            timer.Refresh(timerState);
        if (command == "exit")
        {
            Exit();
        }
        else
        {
            int index = input.GetProperty("state").GetInt32();
            var fields = States[index].Fields;
            var previous = command == "tick" && stateIndex == index ? current : null;
            old = Samples(input.GetProperty("old"), fields, previous);
            current = Samples(input.GetProperty("current"), fields, previous);
            stateIndex = index;
            if (command == "init")
            {
                process?.Dispose();
                process = Process.GetProcessById(input.GetProperty("pid").GetInt32());
                var modules = input.GetProperty("modules").Deserialize<ProcessModuleWow64Safe[]>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
                GameMemory.Current = new GameMemory(protocol, process.Id, input.GetProperty("pointerSize").GetInt32(), modules);
                ScriptPaths.WinePrefix = input.TryGetProperty("winePrefix", out var prefix) ? prefix.GetString() : null;
                version = "";
                Call("init");
            }
            else if (command == "tick")
            {
                if (input.TryGetProperty("event", out var signal) && signal.GetString() is { } name)
                {
                    var previousPhase = Enum.Parse<TimerPhase>(input.GetProperty("previousPhase").GetString()!);
                    timer.Notify(name, previousPhase);
                    Call(name);
                }
                if (Call("update") is not false)
                {
                    // Values introduced by update have no earlier reading on
                    // their first tick. Start their history with this sample.
                    var oldValues = (IDictionary<string, object?>)old;
                    foreach (var field in (IDictionary<string, object?>)current)
                        oldValues.TryAdd(field.Key, field.Value);
                    if (timer.CurrentPhase == TimerPhase.NotRunning && Call("start") is true && Settings.StartEnabled)
                        timer.Enqueue("start");
                    else if (timer.CurrentPhase is TimerPhase.Running or TimerPhase.Paused)
                    {
                        if (usesGameTime && !timer.IsGameTimeInitialized)
                            timer.InitializeGameTime();
                        if (Call("isLoading") is bool loading)
                            timer.IsGameTimePaused = loading;
                        if (Call("gameTime") is TimeSpan time)
                            timer.SetGameTime(time);
                        if (Call("reset") is true)
                        {
                            if (Settings.ResetEnabled)
                                timer.Enqueue("reset");
                        }
                        else if (Call("split") is true && Settings.SplitEnabled)
                            timer.Enqueue("split");
                    }
                }
            }
            else
                throw new InvalidOperationException("Unknown ASL host command");
        }
    }

    private static ExpandoObject Samples(JsonElement source, List<Field> fields, ExpandoObject? previous)
    {
        var values = new ExpandoObject();
        var properties = (IDictionary<string, object?>)values;
        if (previous is not null)
            foreach (var field in (IDictionary<string, object?>)previous)
                properties.Add(field.Key, field.Value);
        foreach (var field in fields)
        {
            if (!source.TryGetProperty(field.Name, out var raw))
                continue;
            if (raw.ValueKind == JsonValueKind.Null)
            {
                properties[field.Name] = null;
                continue;
            }
            properties[field.Name] = field.Kind switch
            {
                "bool" => raw.GetBoolean(),
                "byte" => raw.GetByte(),
                "sbyte" => raw.GetSByte(),
                "short" => raw.GetInt16(),
                "ushort" => raw.GetUInt16(),
                "int" => raw.GetInt32(),
                "uint" => raw.GetUInt32(),
                "long" => raw.GetInt64(),
                "ulong" => raw.GetUInt64(),
                "float" => raw.Deserialize<float>(FloatOptions),
                "double" => raw.Deserialize<double>(FloatOptions),
                var kind when kind.StartsWith("byte", StringComparison.Ordinal) =>
                    raw.EnumerateArray().Select(value => value.GetByte()).ToArray(),
                _ => raw.GetString(),
            };
        }
        return values;
    }

    private void Exit()
    {
        if (process is null)
            return;
        process.Dispose();
        process = null;
        GameMemory.Current = null;
        ScriptPaths.WinePrefix = null;
        current = new ExpandoObject();
        old = new ExpandoObject();
        stateIndex = null;
        Call("exit");
    }

    public void Close()
    {
        Exit();
        Call("shutdown");
    }
}
