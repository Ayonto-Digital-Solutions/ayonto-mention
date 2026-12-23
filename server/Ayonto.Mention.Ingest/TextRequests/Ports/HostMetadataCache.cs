using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// What the metadata said, remembered for at most five minutes (contract §6.5).
    ///
    /// One instance lives as long as the plug-in's process and is used by many threads at
    /// once. It has no clock of its own and no access to the platform: both come with the
    /// step that asks, through <see cref="HostMetadata"/>.
    /// </summary>
    public sealed class HostMetadataCache
    {
        private readonly object _gate = new object();
        private readonly Dictionary<string, Entry> _columns = new Dictionary<string, Entry>(StringComparer.Ordinal);
        private DateTime? _keyIndexActiveSeenOn;

        public static TimeSpan Lifetime
        {
            get { return TimeSpan.FromMinutes(TextLimits.MetadataCacheMinutes); }
        }

        internal bool TryGet(string name, DateTime now, out HostColumn column)
        {
            lock (_gate)
            {
                Entry kept;
                if (_columns.TryGetValue(name, out kept) && IsFresh(kept.SeenOn, now))
                {
                    column = kept.Column;
                    return true;
                }
            }

            column = null;
            return false;
        }

        internal void Put(string name, HostColumn column, DateTime now)
        {
            lock (_gate)
            {
                _columns[name] = new Entry(column, now);
            }
        }

        internal bool KeyIndexSeenActive(DateTime now)
        {
            lock (_gate)
            {
                return _keyIndexActiveSeenOn.HasValue && IsFresh(_keyIndexActiveSeenOn.Value, now);
            }
        }

        internal void RememberKeyIndex(bool active, DateTime now)
        {
            lock (_gate)
            {
                _keyIndexActiveSeenOn = active ? (DateTime?)now : null;
            }
        }

        private static bool IsFresh(DateTime seenOn, DateTime now)
        {
            // An entry from the future means the clock was set back; such an entry is not used.
            return now >= seenOn && now - seenOn < Lifetime;
        }

        private sealed class Entry
        {
            public Entry(HostColumn column, DateTime seenOn)
            {
                Column = column;
                SeenOn = seenOn;
            }

            public HostColumn Column { get; }

            public DateTime SeenOn { get; }
        }
    }

    /// <summary>The metadata as one step sees them: the step's own access, in front of it the shared cache.</summary>
    public sealed class HostMetadata
    {
        private readonly IHostMetadataSource _source;
        private readonly HostMetadataCache _cache;

        public HostMetadata(IHostMetadataSource source, HostMetadataCache cache)
        {
            _source = source ?? throw new ArgumentNullException(nameof(source));
            _cache = cache ?? throw new ArgumentNullException(nameof(cache));
        }

        /// <summary>
        /// Table and column, or null if one of them does not exist. `fresh` asks without
        /// the cache; the answer still replaces what the cache held.
        /// </summary>
        public HostColumn Find(string table, string column, DateTime now, bool fresh)
        {
            string name = table + "|" + column;
            HostColumn kept;
            if (!fresh && _cache.TryGet(name, now, out kept))
            {
                return kept;
            }

            HostColumn found = HostColumn.From(_source.Find(table, column));
            _cache.Put(name, found, now);
            return found;
        }

        /// <summary>
        /// Whether the index of the alternate key is active. Only "active" is remembered:
        /// while it is not, every request asks again and is refused, and the first request
        /// after the index came up is accepted.
        /// </summary>
        public bool KeyIndexActive(DateTime now)
        {
            if (_cache.KeyIndexSeenActive(now))
            {
                return true;
            }

            bool active = _source.KeyIndexActive();
            _cache.RememberKeyIndex(active, now);
            return active;
        }
    }
}
