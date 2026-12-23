using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>A service call that failed for a reason that is not the expected conflict at a service row.</summary>
    public sealed class FakeFault : Exception
    {
        public FakeFault(string message)
            : base(message)
        {
        }

        public FakeFault(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>
    /// What a client gets when a call fails. A violation the plug-in reported carries
    /// `AYONTO_TEXT|CODE|detail` somewhere in the text, with words of the platform
    /// around it; a fault of the platform itself carries no such text (contract §6.13,
    /// point 7).
    /// </summary>
    public sealed class FakeRequestError : Exception
    {
        private static readonly Regex PluginText = new Regex(
            "AYONTO_TEXT\\|([A-Z][A-Z0-9_]*)\\|([^\\r\\n]*?)(?= \\[platform\\]|$)",
            RegexOptions.CultureInvariant);

        public FakeRequestError(string message, Exception innerException)
            : base(message, innerException)
        {
            Match match = PluginText.Match(message);
            if (match.Success)
            {
                PluginCode = match.Groups[1].Value;
                PluginDetail = match.Groups[2].Value;
            }
        }

        /// <summary>The code the plug-in reported, or null if the platform failed by itself.</summary>
        public string PluginCode { get; }

        public string PluginDetail { get; }
    }

    public sealed class FakeUser
    {
        private readonly HashSet<string> _privileges = new HashSet<string>(StringComparer.Ordinal);

        public FakeUser(Guid id)
        {
            Id = id;
            Active = true;
        }

        public Guid Id { get; }

        public bool Active { get; set; }

        public HashSet<string> Privileges
        {
            get { return _privileges; }
        }
    }

    public sealed class FakeHostColumn
    {
        public FakeHostColumn()
        {
            Kind = HostColumnKind.MultiLineText;
        }

        public HostColumnKind Kind { get; set; }

        public bool RichText { get; set; }

        public bool Secured { get; set; }
    }

    public sealed class FakeHostRecord
    {
        private readonly Dictionary<string, string> _text = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly HashSet<Guid> _readers = new HashSet<Guid>();
        private readonly HashSet<Guid> _writers = new HashSet<Guid>();

        public Guid Id { get; set; }

        /// <summary>The value of each text column. A column that is not named is empty.</summary>
        public Dictionary<string, string> Text
        {
            get { return _text; }
        }

        public Guid CreatedBy { get; set; }

        public DateTime CreatedOn { get; set; }

        public Guid ModifiedBy { get; set; }

        public DateTime ModifiedOn { get; set; }

        /// <summary>Who has read access to this record.</summary>
        public HashSet<Guid> Readers
        {
            get { return _readers; }
        }

        /// <summary>Who has write access to this record.</summary>
        public HashSet<Guid> Writers
        {
            get { return _writers; }
        }
    }

    public sealed class FakeHostTable
    {
        private readonly Dictionary<string, FakeHostColumn> _columns =
            new Dictionary<string, FakeHostColumn>(StringComparer.Ordinal);

        private readonly Dictionary<Guid, FakeHostRecord> _records = new Dictionary<Guid, FakeHostRecord>();

        public FakeHostTable(string name)
        {
            Name = name;
            Kind = HostTableKind.Standard;
            HasAuditColumns = true;
        }

        public string Name { get; }

        public HostTableKind Kind { get; set; }

        public bool HasAuditColumns { get; set; }

        public bool OrganizationOwned { get; set; }

        public Dictionary<string, FakeHostColumn> Columns
        {
            get { return _columns; }
        }

        public Dictionary<Guid, FakeHostRecord> Records
        {
            get { return _records; }
        }

        public string ReadPrivilege
        {
            get { return "prvRead" + Name; }
        }

        public string WritePrivilege
        {
            get { return "prvWrite" + Name; }
        }

        public string CreatePrivilege
        {
            get { return "prvCreate" + Name; }
        }

        public FakeHostColumn AddColumn(string name)
        {
            var column = new FakeHostColumn();
            _columns[name] = column;
            return column;
        }

        public FakeHostRecord AddRecord(Guid id, string column, string text, Guid createdBy, DateTime createdOn)
        {
            var record = new FakeHostRecord
            {
                Id = id,
                CreatedBy = createdBy,
                CreatedOn = createdOn,
                ModifiedBy = createdBy,
                ModifiedOn = createdOn,
            };
            record.Text[column] = text;
            _records[id] = record;
            return record;
        }
    }

    /// <summary>One row of the tool table as the model keeps it.</summary>
    public sealed class FakeRow
    {
        private readonly HashSet<Guid> _sharedWith = new HashSet<Guid>();

        public Guid Id { get; set; }

        public string Version { get; set; }

        public Guid OwnerId { get; set; }

        public Guid CreatedBy { get; set; }

        public DateTime CreatedOn { get; set; }

        public RowValues Values { get; set; }

        /// <summary>The users the row is shared with. A new row has no share, whatever lay under its key before.</summary>
        public HashSet<Guid> SharedWith
        {
            get { return _sharedWith; }
        }

        public string Key
        {
            get { return Values.Text(TextColumns.Key); }
        }

        public int? Kind
        {
            get { return Values.Number(TextColumns.Kind); }
        }

        public FakeRow Clone()
        {
            var copy = new FakeRow
            {
                Id = Id,
                Version = Version,
                OwnerId = OwnerId,
                CreatedBy = CreatedBy,
                CreatedOn = CreatedOn,
                Values = Values.Copy(),
            };
            foreach (Guid user in _sharedWith)
            {
                copy._sharedWith.Add(user);
            }

            return copy;
        }
    }
}
