using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The files the tests hold the plug-in against: the contract, the shared scenarios
    /// and the hash vectors. They are embedded, so a test does not depend on where it is
    /// run from, and they are read where they lie in the repository: there is no copy.
    /// </summary>
    internal static class TestData
    {
        private const string DataPrefix = "TextData.";
        private const string SourcePrefix = "IngestSource.";

        private static readonly Lazy<TestJson> ContractFile = new Lazy<TestJson>(() => Json("ayonto_text.contract.json"));
        private static readonly Lazy<TestJson> InstalledFile =
            new Lazy<TestJson>(() => Text.ContractFile.AsOf(RequestKindSpec.InstalledStage));

        private static readonly Lazy<TestJson> ScenarioFile = new Lazy<TestJson>(() => Json("text-protocol.json"));
        private static readonly Lazy<TestJson> ScenarioFileOfM2 = new Lazy<TestJson>(() => Json("text-protocol-m2.json"));
        private static readonly Lazy<TestJson> DeliveryFile = new Lazy<TestJson>(() => Json("mention-delivery.json"));
        private static readonly Lazy<TestJson> HashFile = new Lazy<TestJson>(() => Json("plain-text-hash.json"));

        public static TestJson Contract
        {
            get { return ContractFile.Value; }
        }

        /// <summary>The contract as this version of the plug-in delivers it: with what every stage up to its own adds.</summary>
        public static TestJson InstalledContract
        {
            get { return InstalledFile.Value; }
        }

        public static TestJson Scenarios
        {
            get { return ScenarioFile.Value; }
        }

        /// <summary>What milestone 2 adds to the scenarios, and which of them it replaces.</summary>
        public static TestJson ScenariosOfM2
        {
            get { return ScenarioFileOfM2.Value; }
        }

        /// <summary>The cases of the delivery: texts, links, HTML and whole runs.</summary>
        public static TestJson DeliveryCases
        {
            get { return DeliveryFile.Value; }
        }

        public static TestJson HashVectors
        {
            get { return HashFile.Value; }
        }

        /// <summary>The sources of the plug-in assembly, by file name.</summary>
        public static Dictionary<string, string> IngestSources()
        {
            var sources = new Dictionary<string, string>(StringComparer.Ordinal);
            Assembly assembly = typeof(TestData).Assembly;
            foreach (string resource in assembly.GetManifestResourceNames())
            {
                if (resource.StartsWith(SourcePrefix, StringComparison.Ordinal))
                {
                    sources.Add(resource.Substring(SourcePrefix.Length), Read(assembly, resource));
                }
            }

            return sources;
        }

        private static TestJson Json(string name)
        {
            return TestJson.Parse(Read(typeof(TestData).Assembly, DataPrefix + name));
        }

        private static string Read(Assembly assembly, string resource)
        {
            using (Stream stream = assembly.GetManifestResourceStream(resource))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("the test assembly does not embed " + resource);
                }

                using (var reader = new StreamReader(stream))
                {
                    return reader.ReadToEnd();
                }
            }
        }
    }
}
