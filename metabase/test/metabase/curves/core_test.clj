(ns metabase.curves.core-test
  (:require
   [clojure.test :refer :all]
   [metabase.curves.core :as curves.core]
   [metabase.test :as mt])
  (:import
   (java.time LocalDate)))

(set! *warn-on-reflection* true)

(deftest discount-factor-test
  (testing "zero rate gives a 100 discount factor"
    (is (= 100.0 (curves.core/discount-factor 0.0 0.0028))))
  (testing "continuous compounding on the 100 scale"
    (is (< (Math/abs (- (curves.core/discount-factor 7.5 1.0)
                        92.77434863))
           1e-6)))
  (testing "matches the contract example (bucket 1, tenor 0.0028, df 99.9651169199)"
    ;; rate implied by the example discount factor under continuous compounding
    (is (< (Math/abs (- (curves.core/discount-factor 12.4604137 0.0028)
                        99.9651169199))
           1e-6))))

(defn- rows
  [n]
  (mapv (fn [i]
          {:bucket_id     (inc (mod i 19))
           :tenor_years   (float 0.0028)
           :scenario_code "base"
           :df            (double (- 100 (* 0.01 i)))})
        (range n)))

(deftest export-rows-test
  (testing "returns the rows for the requested snapshot date"
    (mt/with-dynamic-fn-redefs [curves.core/load-rows (fn [snapshot-date]
                                          (is (= (LocalDate/parse "2026-11-28") snapshot-date))
                                          (rows 133))]
      (is (= {:snapshot-date (LocalDate/parse "2026-11-28")
              :rows          (rows 133)}
             (curves.core/export-rows (LocalDate/parse "2026-11-28"))))))
  (testing "404 when the warehouse has no curves at all"
    (mt/with-dynamic-fn-redefs [curves.core/latest-snapshot-date (constantly nil)]
      (is (thrown-with-msg? clojure.lang.ExceptionInfo
                            #"No curves found in the warehouse"
                            (curves.core/export-rows nil)))))
  (testing "404 when the snapshot date has no curves"
    (mt/with-dynamic-fn-redefs [curves.core/load-rows (constantly [])]
      (is (thrown-with-msg? clojure.lang.ExceptionInfo
                            #"No curves found for snapshot date"
                            (curves.core/export-rows (LocalDate/parse "2026-11-28"))))))
  (testing "500 when the grid does not match 19 buckets x 7 scenarios"
    (mt/with-dynamic-fn-redefs [curves.core/load-rows (constantly (rows 100))]
      (is (thrown-with-msg? clojure.lang.ExceptionInfo
                            #"Unexpected row count"
                            (curves.core/export-rows (LocalDate/parse "2026-11-28")))))))
