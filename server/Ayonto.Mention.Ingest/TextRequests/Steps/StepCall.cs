using System;
using System.Collections.Generic;
using System.Globalization;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>One step further up: the context a call was made from.</summary>
    public sealed class AncestorStep
    {
        public AncestorStep(string table, bool marksOwnWrites)
        {
            Table = table;
            MarksOwnWrites = marksOwnWrites;
        }

        /// <summary>The table the step up there runs on.</summary>
        public string Table { get; }

        /// <summary>That step put the marker `ayonto_text.own_write` into its shared variables.</summary>
        public bool MarksOwnWrites { get; }
    }

    /// <summary>
    /// One call of the plug-in as the platform makes it, without any platform type.
    ///
    /// The shell fills this from the execution context and carries back what the step
    /// changed. It holds no logic: which step this is, whether it is allowed and what it
    /// does is decided in <see cref="TextRequestSteps"/>.
    /// </summary>
    public sealed class StepCall
    {
        public string Message { get; set; }

        public int Stage { get; set; }

        /// <summary>0 for a synchronous step, as the execution context reports it.</summary>
        public int Mode { get; set; }

        public string Table { get; set; }

        /// <summary>The user the operation runs for.</summary>
        public Guid UserId { get; set; }

        /// <summary>The user who started the chain of operations.</summary>
        public Guid InitiatingUserId { get; set; }

        /// <summary>Create and Update: the attributes of the write. The processing step changes them.</summary>
        public RowValues Target { get; set; }

        /// <summary>Update, Delete, Restore: the id of the row, if the call names one.</summary>
        public Guid? TargetId { get; set; }

        /// <summary>Delete: the key of the row, if the call names the row by its alternate key.</summary>
        public string TargetKey { get; set; }

        /// <summary>Retrieve: the row on its way to the caller. The result step changes it.</summary>
        public RowValues Delivered { get; set; }

        /// <summary>Retrieve: the id of the delivered row.</summary>
        public Guid? DeliveredId { get; set; }

        /// <summary>Retrieve: the columns the caller asked for. Null: all of them.</summary>
        public IReadOnlyCollection<string> RequestedColumns { get; set; }

        /// <summary>The contexts this call was made from, the nearest first.</summary>
        public IReadOnlyList<AncestorStep> Ancestors { get; set; }

        /// <summary>
        /// Puts the marker `ayonto_text.own_write` into the shared variables of this step,
        /// so that the steps that run for its own writes know them.
        /// </summary>
        public Action MarkOwnWrites { get; set; }

        /// <summary>
        /// Whether this is a write of the plug-in itself (contract §6.4): the user is SYSTEM,
        /// and a context above belongs to a step on the tool table that set the marker. The
        /// depth of the call is never looked at.
        ///
        /// The contexts are read from the nearest upwards, and only as long as they belong
        /// to the tool table: between a write of the plug-in and the step that made it lie
        /// only contexts of that write itself. A context of another table ends the search,
        /// so that a write somebody else makes further down the chain is not taken for one
        /// of the plug-in's.
        /// </summary>
        public bool IsOwnWrite(Guid systemUserId)
        {
            if (UserId != systemUserId || Ancestors == null)
            {
                return false;
            }

            foreach (AncestorStep ancestor in Ancestors)
            {
                if (!string.Equals(ancestor.Table, TextColumns.Table, StringComparison.Ordinal))
                {
                    return false;
                }

                if (ancestor.MarksOwnWrites)
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>
        /// The attributes of a write, with the id of its row among them. The id can come
        /// as an attribute, as the id of the target, or as both; two that differ are no id,
        /// and the guard refuses the row for it.
        /// </summary>
        public static RowValues TargetWithId(RowValues attributes, Guid targetId)
        {
            RowValues values = attributes ?? new RowValues();
            if (targetId == Guid.Empty)
            {
                return values;
            }

            object named = values[TextColumns.TextId];
            if (named == null)
            {
                values[TextColumns.TextId] = targetId;
            }
            else if (!(named is Guid) || (Guid)named != targetId)
            {
                values[TextColumns.TextId] = ForeignValue.Instance;
            }

            return values;
        }
    }

    /// <summary>What a step did, in the words the trace may carry: never content.</summary>
    public sealed class StepReport
    {
        public StepReport(string step, string requestKind, Guid? requestId, string code)
        {
            Step = step;
            RequestKind = requestKind;
            RequestId = requestId;
            Code = code;
        }

        public string Step { get; }

        public string RequestKind { get; }

        public Guid? RequestId { get; }

        /// <summary>The code of a rejection, or null.</summary>
        public string Code { get; }

        /// <summary>One line for the trace: step, request kind, request id, code and duration.</summary>
        public string TraceLine(long milliseconds)
        {
            return Line(Step, RequestKind, RequestId, Code, null, milliseconds);
        }

        internal static string Line(
            string step,
            string requestKind,
            Guid? requestId,
            string code,
            string exceptionType,
            long milliseconds)
        {
            string line = "ayonto_text step=" + (step ?? "none");
            if (requestKind != null)
            {
                line += " kind=" + requestKind;
            }

            if (requestId.HasValue)
            {
                line += " request=" + TextKeys.IdText(requestId.Value);
            }

            if (code != null)
            {
                line += " code=" + code;
            }

            if (exceptionType != null)
            {
                line += " type=" + exceptionType;
            }

            return line + " ms=" + milliseconds.ToString(CultureInfo.InvariantCulture);
        }
    }

    /// <summary>
    /// A call ends as an exception: a violation of the protocol or an unexpected error.
    /// The message is `AYONTO_TEXT|CODE|detail`, the detail the fixed English sentence of
    /// the code. Nothing variable is in it but, for `PROTOCOL_FIELDS`, the name of the
    /// column the check failed at (contract §6.12).
    /// </summary>
    public sealed class TextProtocolException : Exception
    {
        public TextProtocolException(string code)
            : this(code, null, null)
        {
        }

        public TextProtocolException(string code, string column)
            : this(code, column, null)
        {
        }

        public TextProtocolException(string code, string column, Exception innerException)
            : base(Text(code, column), innerException)
        {
            Code = code;
            Column = column;
        }

        public string Code { get; }

        /// <summary>For `PROTOCOL_FIELDS`: the logical name of the first column that failed.</summary>
        public string Column { get; }

        /// <summary>Step, request kind and request id, filled in where the exception leaves the steps.</summary>
        public StepReport Report { get; internal set; }

        /// <summary>One line for the trace. For `INTERNAL` it names the type of the cause, never its text.</summary>
        public string TraceLine(long milliseconds)
        {
            string type = string.Equals(Code, TextErrors.Internal, StringComparison.Ordinal) && InnerException != null
                ? InnerException.GetType().Name
                : null;
            return StepReport.Line(
                Report == null ? null : Report.Step,
                Report == null ? null : Report.RequestKind,
                Report == null ? null : Report.RequestId,
                Code,
                type,
                milliseconds);
        }

        /// <summary>The fixed sentence of a code.</summary>
        public static string Describe(string code)
        {
            foreach (ErrorSpec error in TextErrors.Guard)
            {
                if (string.Equals(error.Code, code, StringComparison.Ordinal))
                {
                    return error.Description;
                }
            }

            foreach (ErrorSpec error in TextErrors.Rejection)
            {
                if (string.Equals(error.Code, code, StringComparison.Ordinal))
                {
                    return error.Description;
                }
            }

            throw new ArgumentException("not a code of the contract", nameof(code));
        }

        private static string Text(string code, string column)
        {
            string detail = Describe(code);
            if (column != null)
            {
                detail += " (" + column + ")";
            }

            return "AYONTO_TEXT|" + code + "|" + detail;
        }
    }
}
