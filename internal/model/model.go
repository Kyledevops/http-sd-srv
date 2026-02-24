package model

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
)

// JSONMap is a helper for storing map[string]string in JSON column
type JSONMap map[string]string

func (j JSONMap) Value() (driver.Value, error) {
	return json.Marshal(j)
}

func (j *JSONMap) Scan(value interface{}) error {
	if value == nil {
		*j = make(JSONMap)
		return nil
	}
	var bytes []byte
	switch v := value.(type) {
	case []byte:
		bytes = v
	case string:
		bytes = []byte(v)
	default:
		return fmt.Errorf("failed to unmarshal JSONMap value: %v", value)
	}
	return json.Unmarshal(bytes, j)
}

// JSONTargets is a helper for storing []TargetItem in JSON column
type JSONTargets []TargetItem

func (j JSONTargets) Value() (driver.Value, error) {
	if j == nil {
		return json.Marshal([]TargetItem{})
	}
	return json.Marshal(j)
}

func (j *JSONTargets) Scan(value interface{}) error {
	if value == nil {
		*j = make(JSONTargets, 0)
		return nil
	}
	var bytes []byte
	switch v := value.(type) {
	case []byte:
		bytes = v
	case string:
		bytes = []byte(v)
	default:
		return fmt.Errorf("failed to unmarshal JSONTargets value: %v", value)
	}
	return json.Unmarshal(bytes, j)
}

// JobGroup stores the names of groups to prevent empty groups from disappearing
type JobGroup struct {
	ID   uint   `gorm:"primaryKey" json:"id"`
	Name string `gorm:"uniqueIndex" json:"name"`
}

type Job struct {
	ID     uint          `gorm:"primaryKey" json:"id"`
	Name   string        `gorm:"uniqueIndex" json:"name"`
	Group  string        `json:"group"` // New Field: Job Grouping
	Status string        `gorm:"default:running" json:"status"`
	Labels JSONMap       `gorm:"type:json" json:"labels"`
	Groups []TargetGroup `gorm:"foreignKey:JobID;constraint:OnDelete:CASCADE" json:"groups,omitempty"`
}

type TargetItem struct {
	Addr    string  `json:"addr"`
	Enabled *bool   `json:"enabled"` // Pointer to distinguish unset (default true) vs false
	Labels  JSONMap `json:"labels"`
}

type TargetGroup struct {
	ID      uint        `gorm:"primaryKey" json:"id"`
	JobID   uint        `json:"job_id"`
	Name    string      `json:"name"`
	Targets JSONTargets `gorm:"type:json" json:"targets"`
	Labels  JSONMap     `gorm:"type:json" json:"labels"`
	Enabled bool        `gorm:"default:true" json:"enabled"`
}
