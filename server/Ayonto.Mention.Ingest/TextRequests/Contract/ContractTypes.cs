using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    // The shapes the constants in TextContract.cs are written in. Nothing here decides
    // anything: these are the rows of the contract's tables, typed.

    /// <summary>What kind of value a column of the tool table holds.</summary>
    public enum ColumnType
    {
        PrimaryKey,
        Text,
        Memo,
        Integer,
        Boolean,
        Choice,
        DateTime,
    }

    /// <summary>One column of the tool table (contract §3).</summary>
    public sealed class ColumnSpec
    {
        public ColumnSpec(
            string logicalName,
            ColumnType type,
            bool required,
            int? maxLength,
            int? minValue,
            int? maxValue,
            string choice)
        {
            LogicalName = logicalName;
            Type = type;
            Required = required;
            MaxLength = maxLength;
            MinValue = minValue;
            MaxValue = maxValue;
            Choice = choice;
        }

        public string LogicalName { get; }

        public ColumnType Type { get; }

        public bool Required { get; }

        public int? MaxLength { get; }

        public int? MinValue { get; }

        public int? MaxValue { get; }

        /// <summary>The name of the choice a choice column takes its values from.</summary>
        public string Choice { get; }
    }

    /// <summary>One code with the fixed English sentence that goes into the message.</summary>
    public sealed class ErrorSpec
    {
        public ErrorSpec(string code, string description)
        {
            Code = code;
            Description = description;
        }

        public string Code { get; }

        public string Description { get; }
    }

    /// <summary>One input column of a request kind and whether it has to be there.</summary>
    public sealed class InputSpec
    {
        public const string Required = "required";

        public const string OneOf = "oneOf";

        public const string Optional = "optional";

        public InputSpec(string column, string need)
        {
            Column = column;
            Need = need;
        }

        public string Column { get; }

        /// <summary>`required`, `oneOf` (exactly one of the columns marked so) or `optional`.</summary>
        public string Need { get; }
    }

    /// <summary>One line of a request kind's check order: when it applies, what is tested, the code if not.</summary>
    public sealed class CheckStep
    {
        public const string Always = "always";

        public const string WithRecordId = "recordId";

        public const string WithDraftId = "draftId";

        public const string WithEnabled = "enabled";

        public CheckStep(string when, string test, string rejection)
        {
            When = when;
            Test = test;
            Rejection = rejection;
        }

        public string When { get; }

        public string Test { get; }

        public string Rejection { get; }
    }

    /// <summary>One request kind (contract §6.7 and §6.8).</summary>
    public sealed class RequestKindSpec
    {
        /// <summary>The stage this version of the plug-in answers: everything later is `NOT_AVAILABLE`.</summary>
        public const string InstalledStage = "M1";

        public const string Computed = "computed";

        public const string Stored = "stored";

        public RequestKindSpec(
            string name,
            int value,
            string availableFrom,
            string delivery,
            bool admin,
            IReadOnlyList<InputSpec> inputs,
            IReadOnlyList<CheckStep> order,
            IReadOnlyList<string> outputColumns,
            IReadOnlyList<string> resultFields,
            IReadOnlyList<string> rejections)
        {
            Name = name;
            Value = value;
            AvailableFrom = availableFrom;
            Delivery = delivery;
            Admin = admin;
            Inputs = inputs;
            Order = order;
            OutputColumns = outputColumns;
            ResultFields = resultFields;
            Rejections = rejections;
        }

        public string Name { get; }

        public int Value { get; }

        public string AvailableFrom { get; }

        /// <summary>`computed`: the result is worked out when the row is retrieved. `stored`: when it is created.</summary>
        public string Delivery { get; }

        public bool Admin { get; }

        public IReadOnlyList<InputSpec> Inputs { get; }

        public IReadOnlyList<CheckStep> Order { get; }

        public IReadOnlyList<string> OutputColumns { get; }

        public IReadOnlyList<string> ResultFields { get; }

        public IReadOnlyList<string> Rejections { get; }

        public bool IsComputed
        {
            get { return string.Equals(Delivery, Computed, StringComparison.Ordinal); }
        }

        public bool IsAvailable
        {
            get { return string.Equals(AvailableFrom, InstalledStage, StringComparison.Ordinal); }
        }
    }

    /// <summary>One setting of a column (contract §9.2).</summary>
    public sealed class SettingSpec
    {
        public const string Boolean = "boolean";

        public const string Integer = "integer";

        public const string Text = "string";

        public const string List = "array";

        public SettingSpec(string path, string type, object defaultValue, int? min, int? max)
        {
            Path = path;
            Type = type;
            Default = defaultValue;
            Min = min;
            Max = max;
        }

        /// <summary>The name with dots between nested objects, e.g. `mentions.inApp.title`.</summary>
        public string Path { get; }

        public string Type { get; }

        /// <summary>The default: a boolean, an integer or a string. Null stands for the empty list.</summary>
        public object Default { get; }

        public int? Min { get; }

        /// <summary>For a text its longest length, for a list its largest number of entries.</summary>
        public int? Max { get; }
    }

    /// <summary>One registration of the plug-in type (contract §6.2).</summary>
    public sealed class StepSpec
    {
        public const string Synchronous = "synchronous";

        /// <summary>What the execution context reports for a synchronous step.</summary>
        public const int SynchronousMode = 0;

        public StepSpec(string name, string message, int stage, string mode, string table, string availableFrom)
        {
            Name = name;
            Message = message;
            Stage = stage;
            Mode = mode;
            Table = table;
            AvailableFrom = availableFrom;
        }

        public string Name { get; }

        public string Message { get; }

        public int Stage { get; }

        public string Mode { get; }

        public string Table { get; }

        public string AvailableFrom { get; }
    }

    /// <summary>One search that does not know the whole key (contract §6.5).</summary>
    public sealed class SearchSpec
    {
        public const string KeyPrefixPath = "keyPrefix";

        public const string OwnerPath = "owner";

        public const string Genuine = "genuine";

        public const string PlainHash = "plainHash";

        public const string NotExpired = "notExpired";

        public const string Field = "field";

        public const string KindRequest = "kindRequest";

        public const string SavedOnDescending = "savedOnDescending";

        public const string NoOrder = "none";

        public SearchSpec(
            string name,
            IReadOnlyList<string> usedBy,
            string path,
            string prefix,
            IReadOnlyList<string> filters,
            string order,
            int most)
        {
            Name = name;
            UsedBy = usedBy;
            Path = path;
            Prefix = prefix;
            Filters = filters;
            Order = order;
            Most = most;
        }

        public string Name { get; }

        public IReadOnlyList<string> UsedBy { get; }

        public string Path { get; }

        /// <summary>The beginning of the key with its placeholders, or null for a search by owner.</summary>
        public string Prefix { get; }

        public IReadOnlyList<string> Filters { get; }

        public string Order { get; }

        /// <summary>The most rows the query ever asks for.</summary>
        public int Most { get; }
    }

    /// <summary>One phase of the clean-up (contract §8.1).</summary>
    public sealed class CleanupPhaseSpec
    {
        public const string Expired = "expired";

        public const string Planted = "planted";

        public const string ColumnNotSupported = "columnNotSupported";

        public const string StaleTooLong = "staleTooLong";

        public const string NoExpiryAndOld = "noExpiryAndOld";

        public CleanupPhaseSpec(
            string name,
            IReadOnlyList<string> keyPrefixes,
            string action,
            string availableFrom,
            IReadOnlyList<string> when)
        {
            Name = name;
            KeyPrefixes = keyPrefixes;
            Action = action;
            AvailableFrom = availableFrom;
            When = when;
        }

        public string Name { get; }

        /// <summary>The part of the key before the first `|`, in the order the phase walks them.</summary>
        public IReadOnlyList<string> KeyPrefixes { get; }

        public string Action { get; }

        public string AvailableFrom { get; }

        public IReadOnlyList<string> When { get; }
    }

    /// <summary>One way an editor may have a draft adopted (contract §6.6).</summary>
    public sealed class AdoptionAlternative
    {
        public AdoptionAlternative(string name, IReadOnlyList<string> checks, string savedWithinGraceOf)
        {
            Name = name;
            Checks = checks;
            SavedWithinGraceOf = savedWithinGraceOf;
        }

        public string Name { get; }

        public IReadOnlyList<string> Checks { get; }

        /// <summary>The host record's time the draft must not be saved much later than, or null.</summary>
        public string SavedWithinGraceOf { get; }
    }

    /// <summary>One kind of row with its key formats and columns (contract §5).</summary>
    public sealed class RowKindSpec
    {
        public RowKindSpec(
            string name,
            string owner,
            IReadOnlyList<string> keyFormats,
            IReadOnlyList<string> required,
            IReadOnlyList<string> optional,
            string expiry)
        {
            Name = name;
            Owner = owner;
            KeyFormats = keyFormats;
            Required = required;
            Optional = optional;
            Expiry = expiry;
        }

        public string Name { get; }

        public string Owner { get; }

        public IReadOnlyList<string> KeyFormats { get; }

        public IReadOnlyList<string> Required { get; }

        public IReadOnlyList<string> Optional { get; }

        public string Expiry { get; }
    }
}

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>Look-ups in the constants of the contract.</summary>
    public static class Contract
    {
        /// <summary>The request kind with this choice value, or null.</summary>
        public static RequestKindSpec RequestKind(int? value)
        {
            if (!value.HasValue)
            {
                return null;
            }

            foreach (RequestKindSpec kind in RequestKindSpecs.All)
            {
                if (kind.Value == value.Value)
                {
                    return kind;
                }
            }

            return null;
        }

        /// <summary>The column of the tool table with this logical name, or null.</summary>
        public static ColumnSpec Column(string logicalName)
        {
            foreach (ColumnSpec column in TextColumns.All)
            {
                if (string.Equals(column.LogicalName, logicalName, StringComparison.Ordinal))
                {
                    return column;
                }
            }

            return null;
        }

        /// <summary>The step registered for this message, stage, mode and table, or null.</summary>
        public static StepSpec Step(string message, int stage, int mode, string table)
        {
            if (mode != StepSpec.SynchronousMode)
            {
                return null;
            }

            foreach (StepSpec step in StepSpecs.All)
            {
                if (step.Stage == stage
                    && string.Equals(step.Message, message, StringComparison.Ordinal)
                    && string.Equals(step.Table, table, StringComparison.Ordinal))
                {
                    return step;
                }
            }

            return null;
        }
    }
}
