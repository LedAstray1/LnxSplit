using System.Collections.Concurrent;
using System.Text.Json;

namespace System.Windows.Forms
{
    public enum MessageBoxButtons { OK }
    public enum MessageBoxIcon { None, Information, Warning, Exclamation, Error }
    public enum DialogResult { OK }

    public static class MessageBox
    {
        private static string? notice;

        public static DialogResult Show(string text, string caption = "", MessageBoxButtons buttons = MessageBoxButtons.OK,
            MessageBoxIcon icon = MessageBoxIcon.None)
        {
            string message = string.IsNullOrEmpty(caption) ? text : $"{caption}: {text}";
            Interlocked.Exchange(ref notice, message);
            Console.Error.WriteLine(message);
            return DialogResult.OK;
        }
        internal static string? TakeNotice() => Interlocked.Exchange(ref notice, null);
    }
}

namespace LiveSplit.Model
{
    public enum TimerPhase { NotRunning, Running, Ended, Paused }
    public enum TimingMethod { RealTime, GameTime }

    public sealed record TimerCommand(string Name, double? Seconds = null, long? Ticks = null,
        int? Index = null, int? PreviousIndex = null, string? TimingMethod = null);
    public sealed record LayoutComponent(string ComponentName);
    public sealed record Segment(string Name);
    public record struct Time(TimeSpan? RealTime, TimeSpan? GameTime)
    {
        public Time(TimeSpan time, TimingMethod method) : this(null, null) => this[method] = time;

        public TimeSpan? this[TimingMethod method]
        {
            readonly get => method == TimingMethod.RealTime ? RealTime : GameTime;
            set
            {
                if (method == TimingMethod.RealTime)
                    RealTime = value;
                else
                    GameTime = value;
            }
        }

        public static Time operator +(Time a, Time b) => new(a.RealTime + b.RealTime, a.GameTime + b.GameTime);
        public static Time operator -(Time a, Time b) => new(a.RealTime - b.RealTime, a.GameTime - b.GameTime);
    }

    public sealed class Layout
    {
        public IReadOnlyList<LayoutComponent> Components { get; } = Array.Empty<LayoutComponent>();
    }

    public sealed class Run
    {
        private readonly Action<TimeSpan> changeOffset;
        private TimeSpan offset;

        internal Run(Action<TimeSpan> changeOffset) => this.changeOffset = changeOffset;

        public int Count { get; private set; }
        public TimeSpan Offset
        {
            get => offset;
            set
            {
                if (offset == value)
                    return;
                offset = value;
                changeOffset(value);
            }
        }

        internal void Refresh(int count, TimeSpan startOffset)
        {
            Count = count;
            offset = startOffset;
        }
    }

    public sealed class LiveSplitState
    {
        private readonly ConcurrentQueue<TimerCommand> commands = new();
        private int currentSplitIndex = -1;
        private TimingMethod timingMethod;
        private Segment? activeSplit;
        private int activeSplitIndex = -1;
        private bool gameTimePaused;
        private bool gameTimeInitialized;
        private TimeSpan loadingTimes;
        public LiveSplitState() => Run = new Run(offset => commands.Enqueue(new("set_run_offset", Ticks: offset.Ticks)));

        public TimerPhase CurrentPhase { get; private set; }
        public int CurrentSplitIndex
        {
            get => currentSplitIndex;
            set
            {
                if (CurrentPhase is not (TimerPhase.Running or TimerPhase.Paused) ||
                    currentSplitIndex < 0 || Run.Count == 0)
                    return;
                int index = Math.Clamp(value, 0, Run.Count - 1);
                if (index == currentSplitIndex)
                    return;
                commands.Enqueue(new("set_split_index", Index: index, PreviousIndex: currentSplitIndex));
                currentSplitIndex = index;
            }
        }
        public Segment? CurrentSplit => currentSplitIndex == activeSplitIndex ? activeSplit : null;
        public TimingMethod CurrentTimingMethod
        {
            get => timingMethod;
            set
            {
                if (value == timingMethod || value is not (TimingMethod.RealTime or TimingMethod.GameTime))
                    return;
                timingMethod = value;
                commands.Enqueue(new("set_timing_method", TimingMethod: value.ToString()));
            }
        }
        public Time CurrentTime { get; private set; }
        public Run Run { get; }
        public Layout Layout { get; } = new();
        public event EventHandler? OnStart;
        public event EventHandler? OnSplit;
        public event EventHandler<TimerPhase>? OnReset;

        public bool IsGameTimePaused
        {
            get => gameTimePaused;
            set
            {
                gameTimePaused = value;
                Enqueue(value ? "pause_game_time" : "resume_game_time");
            }
        }

        public void SetGameTime(TimeSpan time) => commands.Enqueue(new("set_game_time", time.TotalSeconds));
        public void InitializeGameTime() => IsGameTimeInitialized = true;

        public bool IsGameTimeInitialized
        {
            get => gameTimeInitialized;
            set
            {
                gameTimeInitialized = value;
                Enqueue(value ? "initialize_game_time" : "deinitialize_game_time");
            }
        }

        public TimeSpan LoadingTimes
        {
            get => loadingTimes;
            set
            {
                loadingTimes = value;
                commands.Enqueue(new("set_loading_times", value.TotalSeconds));
            }
        }

        internal void Enqueue(string name) => commands.Enqueue(new(name));
        internal void Refresh(JsonElement input)
        {
            CurrentPhase = Enum.Parse<TimerPhase>(input.GetProperty("phase").GetString()!);
            currentSplitIndex = input.GetProperty("index").GetInt32();
            if (input.TryGetProperty("run", out var run))
                Run.Refresh(run.GetProperty("count").GetInt32(), TimeSpan.FromTicks(run.GetProperty("offsetTicks").GetInt64()));
            timingMethod = Enum.Parse<TimingMethod>(input.GetProperty("timingMethod").GetString()!);
            activeSplitIndex = currentSplitIndex;
            activeSplit = input.TryGetProperty("currentSplitName", out var segment) && segment.GetString() is { } name
                ? new Segment(name) : null;
            CurrentTime = new Time(ReadTime(input, "realTime"), ReadTime(input, "gameTime"));
            loadingTimes = ReadTime(input, "loadingTimes") ?? TimeSpan.Zero;
            gameTimeInitialized = input.GetProperty("gameTimeInitialized").GetBoolean();
            gameTimePaused = input.GetProperty("gameTimePaused").GetBoolean();
        }
        private static TimeSpan? ReadTime(JsonElement input, string key) =>
            input.GetProperty(key).ValueKind == JsonValueKind.Number
                ? TimeSpan.FromSeconds(input.GetProperty(key).GetDouble()) : null;

        internal void Notify(string name, TimerPhase previousPhase)
        {
            switch (name)
            {
                case "onStart": OnStart?.Invoke(this, EventArgs.Empty); break;
                case "onSplit": OnSplit?.Invoke(this, EventArgs.Empty); break;
                case "onReset": OnReset?.Invoke(this, previousPhase); break;
            }
        }
        internal List<TimerCommand> Drain()
        {
            var result = new List<TimerCommand>();
            while (commands.TryDequeue(out var command))
                result.Add(command);
            return result;
        }
    }
}

namespace LnxSplit.Asl
{
    public sealed record SettingItem(string Key, string Description, bool Value, string? Parent)
    {
        public string? Tooltip { get; internal set; }
    }

    public sealed class AslSettings(Dictionary<string, bool> overrides)
    {
        private readonly Dictionary<string, SettingItem> byKey = new(StringComparer.Ordinal);
        private readonly HashSet<string> basic = new(StringComparer.Ordinal);
        internal List<SettingItem> Items { get; } = new();
        public string? CurrentDefaultParent { get; set; }
        public bool StartEnabled => BasicEnabled("start");
        public bool SplitEnabled => BasicEnabled("split");
        public bool ResetEnabled => BasicEnabled("reset");

        private bool BasicEnabled(string action) => basic.Contains(action) && overrides.GetValueOrDefault("asl." + action, true);

        internal void ConfigureActions(IEnumerable<ActionBody> actions)
        {
            basic.UnionWith(actions.Where(action => action.HasCode && action.Name is ("start" or "split" or "reset"))
                .Select(action => action.Name));
            foreach (var (name, label) in new[] {
                ("start", "Start automatically"),
                ("split", "Split automatically"),
                ("reset", "Reset automatically"),
            })
                if (basic.Contains(name))
                    Items.Add(new SettingItem("asl." + name, label, BasicEnabled(name), null));
        }

        public void Add(string id, bool default_value = true, string? description = null, string? parent = null)
        {
            parent ??= CurrentDefaultParent;
            if (parent is not null && !byKey.ContainsKey(parent))
                throw new ArgumentException($"Unknown parent setting '{parent}'");
            var item = new SettingItem(id, description ?? id, overrides.GetValueOrDefault(id, default_value), parent);
            byKey.Add(id, item);
            Items.Add(item);
        }

        public void SetToolTip(string id, string text)
        {
            if (!byKey.TryGetValue(id, out var item))
                throw new ArgumentException($"Unknown ASL setting '{id}'");
            item.Tooltip = text;
        }

        public bool ContainsKey(string key) => byKey.ContainsKey(key);

        public bool this[string key]
        {
            get
            {
                while (byKey.TryGetValue(key, out var item))
                {
                    if (!item.Value)
                        return false;
                    if (item.Parent is null)
                        return true;
                    key = item.Parent;
                }
                return false;
            }
        }
    }
}
