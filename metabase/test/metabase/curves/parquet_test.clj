(ns metabase.curves.parquet-test
  (:require
   [clojure.test :refer :all]
   [metabase.curves.parquet :as curves.parquet]
   [metabase.curves.test-util :as curves.test-util])
  (:import
   (java.nio.charset StandardCharsets)))

(set! *warn-on-reflection* true)

(def ^:private scenarios
  ["base" "parallel_up" "parallel_down" "steepener" "flattener" "short_up" "short_down"])

(def ^:private sample-rows
  (mapv (fn [i]
          {:bucket_id     (inc (mod i 19))
           :tenor_years   (float 0.0028)
           :scenario_code (nth scenarios (mod i 7))
           :df            (double (- 100 (* 0.01 i)))})
        (range (* 19 7))))

(deftest round-trip-test
  (let [bytes (curves.parquet/rows->parquet-bytes sample-rows)]
    (testing "has Parquet magic bytes"
      (is (= "PAR1" (String. ^bytes (byte-array (take 4 bytes)) StandardCharsets/UTF_8))))
    (testing "reads back the same rows with contract column types"
      (let [rows (curves.test-util/parquet-bytes->rows bytes)]
        (is (= (* 19 7) (count rows)))
        (is (every? #(instance? Integer (:bucket_id %)) rows))
        (is (every? #(instance? Float (:tenor_years %)) rows))
        (is (every? #(instance? String (:scenario_code %)) rows))
        (is (every? #(instance? Double (:df %)) rows))
        (is (= sample-rows rows))))))
