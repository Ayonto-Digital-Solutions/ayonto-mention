using System;
using System.Collections.Generic;
using System.Globalization;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>A reference to a row of some table, as the owner column holds one.</summary>
    public sealed class RowRef
    {
        public RowRef(string table, Guid id)
        {
            Table = table;
            Id = id;
        }

        public string Table { get; }

        public Guid Id { get; }
    }

    /// <summary>
    /// The value of an attribute the plug-in has no use for: money, a decimal, a list of
    /// parties. The guard only needs to know that there is one.
    /// </summary>
    public sealed class ForeignValue
    {
        public static readonly ForeignValue Instance = new ForeignValue();

        private ForeignValue()
        {
        }
    }

    /// <summary>
    /// The attributes of one row, by logical name.
    ///
    /// Values are a text, a whole number (also for a choice), a yes/no, a time in UTC, an
    /// id, a <see cref="RowRef"/> or a <see cref="ForeignValue"/>. An attribute can be
    /// present with the value null, and that is not the same as absent: null is what a
    /// write sends to empty a column.
    /// </summary>
    public sealed class RowValues
    {
        private readonly Dictionary<string, object> _values = new Dictionary<string, object>(StringComparer.Ordinal);

        public IEnumerable<string> Names
        {
            get { return _values.Keys; }
        }

        public int Count
        {
            get { return _values.Count; }
        }

        /// <summary>Whether the attribute is there at all, even with the value null.</summary>
        public bool Contains(string name)
        {
            return _values.ContainsKey(name);
        }

        /// <summary>Whether the attribute is set: there, and not null.</summary>
        public bool Has(string name)
        {
            object value;
            return _values.TryGetValue(name, out value) && value != null;
        }

        public object this[string name]
        {
            get
            {
                object value;
                return _values.TryGetValue(name, out value) ? value : null;
            }

            set
            {
                _values[name] = value;
            }
        }

        public RowValues Set(string name, object value)
        {
            _values[name] = value;
            return this;
        }

        public void Remove(string name)
        {
            _values.Remove(name);
        }

        public string Text(string name)
        {
            return this[name] as string;
        }

        public int? Number(string name)
        {
            object value = this[name];
            return value is int ? (int?)value : null;
        }

        public bool? Flag(string name)
        {
            object value = this[name];
            return value is bool ? (bool?)value : null;
        }

        public DateTime? Time(string name)
        {
            object value = this[name];
            return value is DateTime ? (DateTime?)value : null;
        }

        public RowValues Copy()
        {
            var copy = new RowValues();
            foreach (KeyValuePair<string, object> pair in _values)
            {
                copy._values[pair.Key] = pair.Value;
            }

            return copy;
        }
    }

    /// <summary>One row of the tool table as a query delivered it.</summary>
    public sealed class TextRow
    {
        public TextRow(Guid id, string version, Guid ownerId, Guid createdBy, DateTime? createdOn, RowValues values)
        {
            Id = id;
            Version = version;
            OwnerId = ownerId;
            CreatedBy = createdBy;
            CreatedOn = createdOn;
            Values = values ?? new RowValues();
        }

        public Guid Id { get; }

        /// <summary>The row version a write or a delete can be made to depend on.</summary>
        public string Version { get; }

        /// <summary>
        /// The row version from the two places a query can deliver it in: the property of
        /// the row, and the column `versionnumber`, which holds the same number. That a
        /// query of several rows fills the property is documented nowhere, so the column is
        /// read along and used if the property is empty. Null if neither has it.
        /// </summary>
        public static string VersionFrom(string rowVersion, object versionNumber)
        {
            if (!string.IsNullOrEmpty(rowVersion))
            {
                return rowVersion;
            }

            return versionNumber is long ? ((long)versionNumber).ToString(CultureInfo.InvariantCulture) : null;
        }

        /// <summary>
        /// The row version for a write or a delete that depends on it. A row that came
        /// without one is not written: unchecked, the write could overwrite what another
        /// request did in the meantime, and nobody would learn of it.
        /// </summary>
        public string VersionForWrite()
        {
            if (string.IsNullOrEmpty(Version))
            {
                throw new RowVersionMissingException();
            }

            return Version;
        }

        public Guid OwnerId { get; }

        public Guid CreatedBy { get; }

        public DateTime? CreatedOn { get; }

        public RowValues Values { get; }

        public string Key
        {
            get { return Values.Text(TextColumns.Key); }
        }

        /// <summary>
        /// A row under a service key is the plug-in's own only if both its owner and its
        /// creator are SYSTEM. Every other one was planted (contract §6.4).
        /// </summary>
        public bool IsGenuine(Guid systemUserId)
        {
            return OwnerId == systemUserId && CreatedBy == systemUserId;
        }

        /// <summary>Dead: the expiry lies in the past. A row without an expiry never dies this way.</summary>
        public bool IsExpired(DateTime now)
        {
            DateTime? expires = Values.Time(TextColumns.ExpiresOn);
            return expires.HasValue && expires.Value <= now;
        }
    }
}
