using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    // What the delivery of a mention needs from the platform beyond the four accesses
    // every request has: shares, notifications, e-mail activities, names and links. As in
    // TextPorts.cs, everything that decides anything lies on this side of the interface.
    //
    // Nothing here can deliver a text of the host column. The delivery does not read one,
    // not even to throw it away (contract §10.3), so there is no way to ask for it.

    /// <summary>The host table and column of a mention, in the words of the metadata.</summary>
    public sealed class DeliveryTable
    {
        public string Table { get; set; }

        public string PrimaryIdColumn { get; set; }

        public string PrimaryNameColumn { get; set; }

        /// <summary>The ownership type as the metadata name it, for example `UserOwned`.</summary>
        public string Ownership { get; set; }

        /// <summary>The name of the Read privilege, or null if the table has none.</summary>
        public string ReadPrivilege { get; set; }

        /// <summary>
        /// The columns of the table that column security protects, by logical name. Null:
        /// nobody knows. SYSTEM reads them all, a recipient does not.
        /// </summary>
        public IReadOnlyCollection<string> SecuredColumns { get; set; }

        /// <summary>The display names of the table by their language (LCID).</summary>
        public IReadOnlyDictionary<int, string> TableLabels { get; set; }

        /// <summary>The display names of the column by their language. Empty: no such column.</summary>
        public IReadOnlyDictionary<int, string> ColumnLabels { get; set; }
    }

    /// <summary>A host record that exists. All the delivery ever learns of it is its name.</summary>
    public sealed class DeliveryRecord
    {
        public DeliveryRecord(string name)
        {
            Name = name;
        }

        /// <summary>The primary name. Null or empty: the record has none, or nobody asked for it.</summary>
        public string Name { get; }
    }

    /// <summary>A user that exists.</summary>
    public sealed class DeliveryPerson
    {
        public DeliveryPerson(string fullName, bool disabled)
        {
            FullName = fullName;
            Disabled = disabled;
        }

        public string FullName { get; }

        public bool Disabled { get; }
    }

    /// <summary>What a user may do with a record, over whatever way.</summary>
    public sealed class DeliveryAccess
    {
        public DeliveryAccess(bool read, bool share)
        {
            Read = read;
            Share = share;
        }

        public bool Read { get; }

        public bool Share { get; }
    }

    /// <summary>What a record shares with one user himself, not with a team he is in.</summary>
    public sealed class OwnShare
    {
        public OwnShare(bool read, bool more)
        {
            Read = read;
            More = more;
        }

        public bool Read { get; }

        /// <summary>The share allows something besides reading.</summary>
        public bool More { get; }
    }

    /// <summary>One in-app notification. Title and text are plain text.</summary>
    public sealed class InAppMessage
    {
        public Guid RecipientId { get; set; }

        public string Title { get; set; }

        public string Body { get; set; }

        /// <summary>How long it stays, in seconds.</summary>
        public int TtlSeconds { get; set; }

        /// <summary>The caption of its one action.</summary>
        public string ActionText { get; set; }

        /// <summary>What the action opens.</summary>
        public string Link { get; set; }
    }

    /// <summary>An e-mail activity. It refers to no record and belongs to SYSTEM.</summary>
    public sealed class EmailMessage
    {
        /// <summary>The id the activity gets: the one of the mention it is for.</summary>
        public Guid Id { get; set; }

        /// <summary>The queue it is sent from.</summary>
        public Guid QueueId { get; set; }

        public Guid RecipientId { get; set; }

        public string Subject { get; set; }

        /// <summary>The body, complete and masked.</summary>
        public string Html { get; set; }
    }

    /// <summary>
    /// The platform itself has refused a call. It is rolled back then, and nothing has
    /// happened. Every other exception means that there was no answer: the call may have
    /// worked, or may still work (contract §10.2, `run.unanswered`).
    ///
    /// The message is a fixed one. What the platform says can quote names and texts, and
    /// it is only in the inner exception, which nobody reads.
    /// </summary>
    public sealed class PlatformRefusedException : Exception
    {
        public PlatformRefusedException()
            : this(null)
        {
        }

        public PlatformRefusedException(Exception innerException)
            : base("the platform refused the call", innerException)
        {
        }
    }

    /// <summary>
    /// The accesses of the delivery (contract §10.2 to §10.4) and of `shares.revoke`
    /// (§6.8.12). All of them run as SYSTEM. What <see cref="GrantRead"/>,
    /// <see cref="CreateEmail"/> and <see cref="SendEmail"/> are refused is a
    /// <see cref="PlatformRefusedException"/>.
    ///
    /// A question for something that is not there has an answer, null or false. That
    /// matters for `shares.revoke`, which runs inside the transaction of its request: a
    /// call that fails there loses the request, whoever catches it (contract §6.5).
    /// </summary>
    public interface IDeliveryPlatform
    {
        /// <summary>The metadata of a table and one of its columns. Null: no such table.</summary>
        DeliveryTable FindTable(string table, string column);

        /// <summary>
        /// The record, by a query on the primary key. Null: no such record. It reads
        /// `nameColumn` and no other column; without one it only looks whether there is a record.
        /// </summary>
        DeliveryRecord FindRecord(DeliveryTable table, Guid recordId, string nameColumn);

        /// <summary>The user, by a query. Null: no such user.</summary>
        DeliveryPerson FindPerson(Guid userId);

        /// <summary>The language the user chose for the user interface (LCID). Null: nobody knows.</summary>
        int? LanguageOf(Guid userId);

        /// <summary>The base language of the environment (LCID). Null: nobody knows.</summary>
        int? BaseLanguage();

        /// <summary>The address of the environment, as `RetrieveCurrentOrganization` names it.</summary>
        string WebApplication();

        /// <summary>What the user may do with the record. Fails if the record or the user does not exist.</summary>
        DeliveryAccess AccessOf(Guid userId, DeliveryTable table, Guid recordId);

        /// <summary>What the record shares with the user himself. Fails if the record does not exist.</summary>
        OwnShare ShareWith(Guid userId, DeliveryTable table, Guid recordId);

        /// <summary>Shares the record with the user, to read and nothing else.</summary>
        void GrantRead(Guid userId, DeliveryTable table, Guid recordId);

        /// <summary>Takes back everything the record shares with the user himself.</summary>
        void Revoke(Guid userId, DeliveryTable table, Guid recordId);

        /// <summary>Sends a notification. Returns its id, or null if the platform names none.</summary>
        Guid? Notify(InAppMessage message);

        /// <summary>Whether there is a queue with this id, by a query.</summary>
        bool HasQueue(Guid queueId);

        /// <summary>The e-mail address of a user, by a query. Null or empty: he has none.</summary>
        string AddressOf(Guid userId);

        /// <summary>Creates the activity with the id of the message. Does not send it.</summary>
        void CreateEmail(EmailMessage message);

        void SendEmail(Guid activityId);

        /// <summary>The `statuscode` of an e-mail activity, by a query. Null: no such activity.</summary>
        int? EmailStatus(Guid activityId);

        void DeleteEmail(Guid activityId);

        /// <summary>Whether there is a table of this name, asked over the metadata.</summary>
        bool HasTable(string table);

        /// <summary>Creates a row of text columns in a table that is not the host's.</summary>
        void CreateRow(string table, IReadOnlyList<KeyValuePair<string, string>> columns);
    }
}
