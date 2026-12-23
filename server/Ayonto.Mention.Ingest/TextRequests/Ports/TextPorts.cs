using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    // What the request logic needs from the platform, and nothing more. Everything that
    // decides anything lives on this side of these interfaces and knows no SDK type; the
    // adapters behind them only carry a call across. That is what lets the rules be
    // tested on any machine against a model of Dataverse.
    //
    // No method here is used to steer the flow by a caught error: a query answers with no
    // rows, a privilege or access question with an answer. A call that fails all the same
    // ends the request (contract §6.5).

    /// <summary>The order a query for rows of the tool table asks for.</summary>
    public enum RowOrder
    {
        None,
        KeyAscending,
        SavedOnDescending,
    }

    /// <summary>
    /// One query for rows of the tool table. Every condition that is set must hold; a
    /// condition that is not set does not restrict anything.
    /// </summary>
    public sealed class RowQuery
    {
        /// <summary>The row with this primary key.</summary>
        public Guid? Id { get; set; }

        /// <summary>The row with exactly this key.</summary>
        public string Key { get; set; }

        /// <summary>A search pattern for the key (<see cref="TextKeys.BeginsWithPattern"/>).</summary>
        public string KeyPattern { get; set; }

        /// <summary>Only keys that sort after this one.</summary>
        public string KeyAfter { get; set; }

        public Guid? OwnerId { get; set; }

        /// <summary>Owner and creator are this user: the plug-in's own rows.</summary>
        public Guid? GenuineFor { get; set; }

        public int? Kind { get; set; }

        public string PlainHash { get; set; }

        public string SourceField { get; set; }

        /// <summary>The expiry lies after this moment. Rows without an expiry do not match.</summary>
        public DateTime? ExpiresAfter { get; set; }

        /// <summary>
        /// Rows that hold Markdown, or whose owner or creator is not this user. The
        /// clean-up asks so for field states: all others have nothing it could do.
        /// </summary>
        public Guid? WithMarkdownOrNotOwnedBy { get; set; }

        public RowOrder Order { get; set; }

        /// <summary>The most rows the query asks for. It never asks for more.</summary>
        public int Most { get; set; }

        /// <summary>The columns to read. Owner, creator, creation time and row version always come along.</summary>
        public IReadOnlyList<string> Columns { get; set; }
    }

    /// <summary>
    /// A write hit a service row another request changed, deleted or created in the
    /// meantime: the row version no longer fits, the row is gone, or its key is taken.
    /// The expected conflict, as opposed to everything else that can go wrong.
    /// </summary>
    public sealed class RowConflictException : Exception
    {
        public RowConflictException()
        {
        }

        public RowConflictException(string message)
            : base(message)
        {
        }

        public RowConflictException(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>The rows of the tool table, read and written through the SYSTEM access.</summary>
    public interface ITextRows
    {
        /// <summary>A query, never a retrieve: nothing found is an empty list.</summary>
        IReadOnlyList<TextRow> Query(RowQuery query);

        /// <summary>Creates a row without an id; the server assigns it. A taken key is a <see cref="RowConflictException"/>.</summary>
        Guid Create(RowValues values);

        /// <summary>
        /// Changes a row. With a row version the write depends on it and a row changed in
        /// the meantime is a <see cref="RowConflictException"/>; null writes without the check.
        /// </summary>
        void Update(Guid id, RowValues changes, string ifVersion);

        /// <summary>Deletes a row, depending on its row version. A row already gone is a <see cref="RowConflictException"/>.</summary>
        void Delete(Guid id, string ifVersion);
    }

    /// <summary>What kind of table a host table is.</summary>
    public enum HostTableKind
    {
        Standard,
        Virtual,
        Elastic,
        Other,
    }

    /// <summary>What kind of column a host column is.</summary>
    public enum HostColumnKind
    {
        SingleLineText,
        MultiLineText,
        Other,
    }

    /// <summary>What the metadata say about one host table and column.</summary>
    public sealed class HostColumn
    {
        public string Table { get; set; }

        public string Column { get; set; }

        public HostTableKind TableKind { get; set; }

        /// <summary>The table has `createdby`, `createdon`, `modifiedby` and `modifiedon`.</summary>
        public bool HasAuditColumns { get; set; }

        /// <summary>The table belongs to the organization: no row has an owner.</summary>
        public bool OrganizationOwned { get; set; }

        public string PrimaryIdColumn { get; set; }

        public HostColumnKind ColumnKind { get; set; }

        /// <summary>The column is formatted as rich text.</summary>
        public bool RichText { get; set; }

        /// <summary>Column security is switched on for the column.</summary>
        public bool Secured { get; set; }

        public string ReadPrivilege { get; set; }

        public string WritePrivilege { get; set; }

        public string CreatePrivilege { get; set; }

        /// <summary>
        /// Building block `U` (contract §6.5): a standard table with the four system
        /// columns, and a plain text column without rich text and without column security.
        /// </summary>
        public bool Supported
        {
            get
            {
                return TableKind == HostTableKind.Standard
                    && HasAuditColumns
                    && (ColumnKind == HostColumnKind.SingleLineText || ColumnKind == HostColumnKind.MultiLineText)
                    && !RichText
                    && !Secured;
            }
        }
    }

    /// <summary>The metadata of host tables and of the tool table's key, asked as SYSTEM and without a cache.</summary>
    public interface IHostMetadataSource
    {
        /// <summary>
        /// Table and column by name. A table or column that does not exist is null, not an
        /// error. A lookup that fails throws, and the request ends.
        /// </summary>
        HostColumn Find(string table, string column);

        /// <summary>Whether the index of the tool table's alternate key is active.</summary>
        bool KeyIndexActive();
    }

    /// <summary>One host record as a query on its primary key delivered it.</summary>
    public sealed class HostRecord
    {
        public HostRecord(string plainText, Guid createdBy, DateTime createdOn, Guid modifiedBy, DateTime modifiedOn)
        {
            PlainText = plainText ?? string.Empty;
            CreatedBy = createdBy;
            CreatedOn = createdOn;
            ModifiedBy = modifiedBy;
            ModifiedOn = modifiedOn;
        }

        /// <summary>The value of the host column. An empty column is the empty text.</summary>
        public string PlainText { get; }

        public Guid CreatedBy { get; }

        public DateTime CreatedOn { get; }

        public Guid ModifiedBy { get; }

        public DateTime ModifiedOn { get; }
    }

    /// <summary>Host records, read by a query on the primary key and never by a retrieve.</summary>
    public interface IHostRecords
    {
        /// <summary>
        /// Reads the record with the identity of a user, or as SYSTEM when no user is named.
        /// A record that does not exist or that the user may not read is null.
        /// </summary>
        HostRecord Find(HostColumn column, string recordId, Guid? asUser);
    }

    /// <summary>What a user may do with one record.</summary>
    public sealed class RecordAccess
    {
        public RecordAccess(bool read, bool write)
        {
            Read = read;
            Write = write;
        }

        public bool Read { get; }

        public bool Write { get; }
    }

    /// <summary>Questions about rights, asked as SYSTEM. Each one has an answer; none throws for "no".</summary>
    public interface IRights
    {
        /// <summary>The privilege query: whether the user holds the privilege, teams included.</summary>
        bool HasPrivilege(Guid userId, string privilegeName);

        /// <summary>The access query: what the user may do with one record.</summary>
        RecordAccess Access(Guid userId, HostColumn column, string recordId);

        /// <summary>Whether the user exists and is not disabled.</summary>
        bool IsActiveUser(Guid userId);
    }

    /// <summary>Everything one step works with.</summary>
    public sealed class TextServices
    {
        public TextServices(
            ITextRows rows,
            IHostRecords hosts,
            IRights rights,
            HostMetadata metadata,
            Guid systemUserId)
        {
            Rows = rows;
            Hosts = hosts;
            Rights = rights;
            Metadata = metadata;
            SystemUserId = systemUserId;
        }

        public ITextRows Rows { get; }

        public IHostRecords Hosts { get; }

        public IRights Rights { get; }

        public HostMetadata Metadata { get; }

        /// <summary>The id of the SYSTEM user, found out with `WhoAmI` over the SYSTEM access.</summary>
        public Guid SystemUserId { get; }
    }
}
