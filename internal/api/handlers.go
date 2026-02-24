package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"http-sd-srv/internal/database"
	"http-sd-srv/internal/model"

	"github.com/gin-gonic/gin"
)

// --- Handlers: Jobs ---

func ListJobGroups(c *gin.Context) {
	var groups []model.JobGroup
	database.DB.Find(&groups)
	c.JSON(http.StatusOK, groups)
}

func GetJobs(c *gin.Context) {
	var jobs []model.Job
	database.DB.Find(&jobs)
	c.JSON(http.StatusOK, jobs)
}

func CreateJob(c *gin.Context) {
	var job model.Job
	if err := c.ShouldBindJSON(&job); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	job.Group = strings.TrimSpace(job.Group)
	if result := database.DB.Create(&job); result.Error != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Job likely already exists"})
		return
	}
	if job.Group != "" {
		database.DB.FirstOrCreate(&model.JobGroup{Name: job.Group}, model.JobGroup{Name: job.Group})
	}
	c.JSON(http.StatusOK, job)
}

func UpdateJob(c *gin.Context) {
	id := c.Param("id")
	var job model.Job
	if result := database.DB.First(&job, id); result.Error != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Job not found"})
		return
	}

	var updateData model.Job
	if err := c.ShouldBindJSON(&updateData); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	updateData.Group = strings.TrimSpace(updateData.Group)

	// Only update fields that are present in the request (basic GORM updates)
	database.DB.Model(&job).Updates(updateData)

	if updateData.Group != "" {
		database.DB.FirstOrCreate(&model.JobGroup{Name: updateData.Group}, model.JobGroup{Name: updateData.Group})
	}

	// Re-read the updated record to return accurate data
	database.DB.First(&job, id)
	c.JSON(http.StatusOK, job)
}

func DeleteJob(c *gin.Context) {
	id := c.Param("id")
	if result := database.DB.Delete(&model.Job{}, id); result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// --- Handlers: Groups ---

func GetJobGroups(c *gin.Context) {
	jobID := c.Param("job_id")
	var groups []model.TargetGroup
	database.DB.Where("job_id = ?", jobID).Find(&groups)
	c.JSON(http.StatusOK, groups)
}

func CreateGroup(c *gin.Context) {
	jobID := c.Param("job_id")
	var group model.TargetGroup
	if err := c.ShouldBindJSON(&group); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var j model.Job
	if result := database.DB.First(&j, jobID); result.Error != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Job not found"})
		return
	}

	group.JobID = j.ID
	if result := database.DB.Create(&group); result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	c.JSON(http.StatusOK, group)
}

func UpdateGroup(c *gin.Context) {
	id := c.Param("id")
	var group model.TargetGroup
	if result := database.DB.First(&group, id); result.Error != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Group not found"})
		return
	}

	var updateData model.TargetGroup
	if err := c.ShouldBindJSON(&updateData); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	database.DB.Model(&group).Updates(updateData)

	// Re-read the updated record to return accurate data
	database.DB.First(&group, id)
	c.JSON(http.StatusOK, group)
}

func DeleteGroup(c *gin.Context) {
	id := c.Param("id")
	if result := database.DB.Delete(&model.TargetGroup{}, id); result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func DeleteJobGroup(c *gin.Context) {
	groupName := c.Param("group")
	// Bulk update all jobs in this group to 'default'
	result := database.DB.Model(&model.Job{}).Where("`group` = ?", groupName).Update("group", "default")
	if result.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": result.Error.Error()})
		return
	}

	// Delete from JobGroup table (except "default")
	if groupName != "default" {
		database.DB.Where("name = ?", groupName).Delete(&model.JobGroup{})
	}

	c.JSON(http.StatusOK, gin.H{"migrated_count": result.RowsAffected})
}

// --- Service Discovery Logic ---

type SDConfig struct {
	Targets []string          `json:"targets"`
	Labels  map[string]string `json:"labels"`
}

func generateSDConfigs(jobs []model.Job) []SDConfig {
	sdConfigs := make([]SDConfig, 0)

	for _, job := range jobs {
		if job.Status != "running" {
			continue
		}

		for _, group := range job.Groups {
			if !group.Enabled {
				continue
			}

			// Key: JSON string of sorted label dict, Value: List of addresses
			groupedTargets := make(map[string][]string)

			// Base Labels
			baseLabels := make(map[string]string)
			// Apply Job Labels
			for k, v := range job.Labels {
				baseLabels[k] = v
			}
			// Apply Group Labels
			for k, v := range group.Labels {
				baseLabels[k] = v
			}

			baseLabels["job"] = job.Name

			groupName := group.Name
			if groupName == "" {
				groupName = fmt.Sprintf("group-%d", group.ID)
			}
			baseLabels["target_group"] = groupName

			for _, t := range group.Targets {
				if t.Enabled != nil && !*t.Enabled {
					continue
				}

				// Combine labels
				effectiveLabels := make(map[string]string)
				for k, v := range baseLabels {
					effectiveLabels[k] = v
				}
				for k, v := range t.Labels {
					effectiveLabels[k] = v
				}

				// json.Marshal sorts map keys alphabetically, producing stable grouping keys
				labelBytes, _ := json.Marshal(effectiveLabels)
				labelKey := string(labelBytes)

				groupedTargets[labelKey] = append(groupedTargets[labelKey], t.Addr)
			}
			// Convert map back to slice
			for labelJSON, addrs := range groupedTargets {
				var labels map[string]string
				json.Unmarshal([]byte(labelJSON), &labels)
				sdConfigs = append(sdConfigs, SDConfig{
					Targets: addrs,
					Labels:  labels,
				})
			}
		}
	}

	return sdConfigs
}

func GetGlobalSD(c *gin.Context) {
	var jobs []model.Job
	// Updated: Only return jobs in "default" group (or empty, treating as default)
	database.DB.Preload("Groups").Where("status = ? AND (`group` = ? OR `group` = ? OR `group` IS NULL)", "running", "default", "").Find(&jobs)
	c.JSON(http.StatusOK, generateSDConfigs(jobs))
}

func GetGroupSD(c *gin.Context) {
	group := c.Param("group")
	var jobs []model.Job
	database.DB.Preload("Groups").Where("status = ? AND `group` = ?", "running", group).Find(&jobs)
	c.JSON(http.StatusOK, generateSDConfigs(jobs))
}

func GetGroupJobSD(c *gin.Context) {
	group := c.Param("group")
	jobName := c.Param("job")

	var job model.Job
	// Ensure job matches both name and group
	result := database.DB.Preload("Groups").Where("name = ? AND `group` = ?", jobName, group).First(&job)

	if result.Error != nil || job.Status != "running" {
		c.JSON(http.StatusOK, []SDConfig{})
		return
	}
	c.JSON(http.StatusOK, generateSDConfigs([]model.Job{job}))
}
