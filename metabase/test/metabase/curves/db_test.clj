(ns metabase.curves.db-test
  (:require
   [clojure.test :refer :all]
   [metabase.curves.db :as curves.db]
   [metabase.curves.settings :as curves.settings]
   [metabase.test :as mt]
   [toucan2.core :as t2]))

(set! *warn-on-reflection* true)

(defn- insert-mart-view! [db-id]
  (t2/insert-returning-pk! (t2/table-name :model/Table)
                           {:db_id       db-id
                            :schema      "mart"
                            :name        "v_irrbb_curve"
                            :active      true
                            :created_at  :%now
                            :updated_at  :%now}))

(deftest warehouse-database-id-test
  (mt/with-temp [:model/Database warehouse-db {:name "Warehouse (any name)"}]
    (let [table-id (insert-mart-view! (:id warehouse-db))]
      (try
        (testing "resolves the warehouse database via the synced mart.v_irrbb_curve, ignoring the connection name"
          (is (= (:id warehouse-db) (curves.db/warehouse-database-id))))
        (finally
          (t2/delete! :model/Table :id table-id)))))
  (mt/with-temp [:model/Database named-db {:name "curves_db"}]
    (testing "falls back to the configured connection name when no synced view exists"
      (mt/with-dynamic-fn-redefs [curves.db/warehouse-database-id-by-view (constantly nil)]
        (is (= (:id named-db) (curves.db/warehouse-database-id))))))
  (testing "500 when neither the synced view nor the named connection exists"
    (mt/with-dynamic-fn-redefs [curves.db/warehouse-database-id-by-view (constantly nil)
                                curves.settings/curves-warehouse-database (constantly "missing-db")]
      (is (thrown-with-msg? clojure.lang.ExceptionInfo
                            #"Curves warehouse view mart\.v_irrbb_curve was not synced"
                            (curves.db/warehouse-database-id))))))
