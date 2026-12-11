(ns metabase.curves.db
  "Application-database access for the curves export."
  (:require
   [metabase.api.common :as api]
   [metabase.curves.settings :as curves.settings]
   [metabase.util.i18n :refer [tru]]
   [toucan2.core :as t2]))

(set! *warn-on-reflection* true)

(defn warehouse-database-id
  "ID of the Database whose connection points at the curves warehouse, per
  [[curves.settings/curves-warehouse-database]]. Throws a 500 when it is not configured."
  []
  (let [database-name (curves.settings/curves-warehouse-database)
        database-id   (some-> (t2/select-one :model/Database :name database-name) :id)]
    (api/check-500 database-id
                   (tru "Curves warehouse database {0} is not configured." (pr-str database-name)))))
