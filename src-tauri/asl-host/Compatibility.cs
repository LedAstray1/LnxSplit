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

    public sealed record TimerCommand(string Name, double? Seconds = null);
    public sealed record LayoutComponent(string ComponentName);
    public readonly record struct Time(TimeSpan? RealTime, TimeSpan? GameTime);

    public sealed class Layout
    {
        public IReadOnlyList<LayoutComponent> Components { get; } = Array.Empty<LayoutComponent>();
    }

    public sealed class LiveSplitState
    {
        private readonly ConcurrentQueue<TimerCommand> commands = new();
        private bool gameTimePaused;
        private bool gameTimeInitialized;
        private TimeSpan loadingTimes;
        public TimerPhase CurrentPhase { get; private set; }
        public int CurrentSplitIndex { get; private set; } = -1;
        public TimingMethod CurrentTimingMethod { get; private set; }
        public Time CurrentTime { get; private set; }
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
            CurrentSplitIndex = input.GetProperty("index").GetInt32();
            CurrentTimingMethod = Enum.Parse<TimingMethod>(input.GetProperty("timingMethod").GetString()!);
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
    public sealed record SettingItem(string Key, string Description, bool Value, string? Parent);

    public sealed class AslSettings(Dictionary<string, bool> overrides)
    {
        private readonly Dictionary<string, SettingItem> byKey = new(StringComparer.Ordinal);
        internal List<SettingItem> Items { get; } = new();
        public string? CurrentDefaultParent { get; set; }
        public bool StartEnabled => overrides.GetValueOrDefault("asl.start", true);
        public bool SplitEnabled => overrides.GetValueOrDefault("asl.split", true);
        public bool ResetEnabled => overrides.GetValueOrDefault("asl.reset", true);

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
            if (!byKey.ContainsKey(id))
                throw new ArgumentException($"Unknown ASL setting '{id}'");
        }

        public bool this[string key]
        {
            get
            {
                var item = byKey[key];
                return item.Value && (item.Parent is null || this[item.Parent]);
            }
        }
    }
}
