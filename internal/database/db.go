package database

import (
	"log"
	"os"

	"http-sd-srv/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

var DB *gorm.DB

func InitDB() {
	var err error
	os.MkdirAll("data", 0755)
	DB, err = gorm.Open(sqlite.Open("data/config.db"), &gorm.Config{})
	if err != nil {
		log.Fatal("failed to connect database")
	}

	// Auto Migrate
	err = DB.AutoMigrate(&model.Job{}, &model.TargetGroup{}, &model.JobGroup{})
	if err != nil {
		log.Fatal("failed to migrate database:", err)
	}

	// Data Migration: Ensure "default" group exists in JobGroup
	DB.FirstOrCreate(&model.JobGroup{Name: "default"}, model.JobGroup{Name: "default"})

	// Data Migration: Sync existing groups from Jobs to JobGroup
	var groups []string
	DB.Model(&model.Job{}).Distinct().Pluck("group", &groups)
	for _, g := range groups {
		if g != "" {
			DB.FirstOrCreate(&model.JobGroup{Name: g}, model.JobGroup{Name: g})
		}
	}

	// Data Migration: Ensure all jobs have a group, default to "default"
	// SQLite doesn't strictly enforce empty strings vs nulls the same way as others potentiall, so check both
	result := DB.Model(&model.Job{}).Where("`group` = ? OR `group` IS NULL", "").Update("group", "default")
	if result.Error != nil {
		log.Printf("Warning: Failed to migrate empty groups to 'default': %v", result.Error)
	} else if result.RowsAffected > 0 {
		log.Printf("Migrated %d jobs to 'default' group", result.RowsAffected)
	}
}
