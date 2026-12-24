(ns metabase.curves.parquet
  "Encode curve export rows as a Parquet file."
  (:import
   (java.io ByteArrayOutputStream)
   (org.apache.avro Schema$Parser)
   (org.apache.avro.generic GenericData$Record)
   (org.apache.hadoop.conf Configuration)
   (org.apache.parquet.avro AvroParquetWriter)
   (org.apache.parquet.hadoop.metadata CompressionCodecName)
   (org.apache.parquet.io OutputFile PositionOutputStream)))

(set! *warn-on-reflection* true)

(def ^:private row-schema
  "Avro schema mirroring the external curves contract: int32 bucket_id, float32 tenor_years, string scenario_code,
  float64 df."
  (.parse (Schema$Parser.)
          (str "{\"type\":\"record\",\"name\":\"CurveRow\",\"fields\":["
               "{\"name\":\"bucket_id\",\"type\":\"int\"},"
               "{\"name\":\"tenor_years\",\"type\":\"float\"},"
               "{\"name\":\"scenario_code\",\"type\":\"string\"},"
               "{\"name\":\"df\",\"type\":\"double\"}]}")))

(defn- ->position-output-stream
  ^PositionOutputStream [^ByteArrayOutputStream out]
  (proxy [PositionOutputStream] []
    (getPos [] (.size out))
    (write
      ([x] (if (number? x)
             (.write out (int x))
             (.write out ^bytes x)))
      ([^bytes b off len] (.write out b (int off) (int len))))))

(defn- ->output-file
  ^OutputFile [^ByteArrayOutputStream out]
  (reify OutputFile
    (create [_ _] (->position-output-stream out))
    (createOrOverwrite [_ _] (->position-output-stream out))
    (supportsBlockSize [_] false)
    (defaultBlockSize [_] 0)))

(defn rows->parquet-bytes
  "Encode `rows` (maps with :bucket_id :tenor_years :scenario_code :df) as a gzip-compressed Parquet file and
  return its bytes. GZIP is pure-JVM; Snappy needs a glibc native library that Alpine runner images lack."
  ^bytes [rows]
  (let [out (ByteArrayOutputStream.)]
    (with-open [writer (-> (AvroParquetWriter/builder (->output-file out))
                           (.withSchema row-schema)
                           (.withConf (Configuration.))
                           (.withCompressionCodec CompressionCodecName/GZIP)
                           (.build))]
      (doseq [{:keys [bucket_id tenor_years scenario_code df]} rows]
        (let [record (GenericData$Record. row-schema)]
          (.put record "bucket_id" (Integer/valueOf (int bucket_id)))
          (.put record "tenor_years" (Float/valueOf (float tenor_years)))
          (.put record "scenario_code" (str scenario_code))
          (.put record "df" (Double/valueOf (double df)))
          (.write writer record))))
    (.toByteArray out)))
