export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type UserRole = 'STAFF' | 'MHO_ADMIN' | 'MHO_HEAD'
export type UserStatus = 'pending' | 'approved' | 'rejected'

export type LeaveType = string

export type LeaveStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'RECOMMENDED'
  | 'NOT_RECOMMENDED'
  | 'APPROVED'
  | 'DISAPPROVED'
  | 'CANCELLED'
  | 'PENDING'
  | 'REJECTED'

export type ActingAsRole =
  | 'applicant'
  | 'supervisor'
  | 'mho_head'
  | 'acting_head'
  | 'higher_authority'
  | 'admin'

export type StaffCadre = 'Physician' | 'Nurse' | 'Midwife' | 'MedTech' | 'Admin/Support' | 'Other'
export type SeparationStatus = 'Active' | 'Retired' | 'Terminated' | 'Resigned'
export type SeparationCategory =
  | 'Active'
  | 'Optional Retirement'
  | 'Mandatory Retirement'
  | 'Resignation'
  | 'End of Contract'
  | 'Administrative Offense / Termination'
  | 'Other'
export type UnitType = 'Main MHO' | 'BHU'

export type CommutationType = 'requested' | 'not_requested'
export type RecommendationType = 'for_approval' | 'for_disapproval'

export interface LeaveDetails {
  location?: 'within_philippines' | 'abroad'
  care_type?: 'in_hospital' | 'out_patient'
  illness?: string
  study_purpose?: 'masters_completion' | 'bar_board_review'
  other_purpose?: 'monetization' | 'terminal_leave'
  specify?: string
  [key: string]: unknown
}

export interface CreditsSnapshot {
  as_of_date: string
  vacation: {
    total_earned: number
    less_this_app: number
    balance: number
  }
  sick: {
    total_earned: number
    less_this_app: number
    balance: number
  }
  total: {
    total_earned: number
    less_this_app: number
    balance: number
  }
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          employee_id?: string | null
          full_name: string
          email: string
          role: UserRole
          status: UserStatus
          reviewed_by?: string | null
          reviewed_at?: string | null
          avatar_url?: string | null
          position: string | null
          facility_id?: string | null
          barangay_id?: string | null
          supervisor_id?: string | null
          employment_status?: string
          contact_number?: string | null
          staff_cadre?: StaffCadre
          separation_status?: SeparationStatus
          separation_category?: SeparationCategory
          separation_date?: string | null
          separation_reason?: string | null
          is_archived?: boolean
          retirement_eligible_since?: string | null
          service_extended_until_65?: boolean
          service_extension_note?: string | null
          service_extension_by?: string | null
          service_extension_at?: string | null
          license_number?: string | null
          license_type?: string | null
          license_expiry_date?: string | null
          privacy_accepted_at?: string | null
          vacation_credits: number
          sick_credits: number
          emergency_credits: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          employee_id?: string | null
          full_name: string
          email: string
          role?: UserRole
          status?: UserStatus
          reviewed_by?: string | null
          reviewed_at?: string | null
          avatar_url?: string | null
          position?: string | null
          facility_id?: string | null
          barangay_id?: string | null
          supervisor_id?: string | null
          employment_status?: string
          contact_number?: string | null
          staff_cadre?: StaffCadre
          separation_status?: SeparationStatus
          separation_category?: SeparationCategory
          separation_date?: string | null
          separation_reason?: string | null
          is_archived?: boolean
          retirement_eligible_since?: string | null
          service_extended_until_65?: boolean
          service_extension_note?: string | null
          service_extension_by?: string | null
          service_extension_at?: string | null
          license_number?: string | null
          license_type?: string | null
          license_expiry_date?: string | null
          privacy_accepted_at?: string | null
          vacation_credits?: number
          sick_credits?: number
          emergency_credits?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          employee_id?: string | null
          full_name?: string
          email?: string
          role?: UserRole
          status?: UserStatus
          reviewed_by?: string | null
          reviewed_at?: string | null
          avatar_url?: string | null
          position?: string | null
          facility_id?: string | null
          barangay_id?: string | null
          supervisor_id?: string | null
          employment_status?: string
          contact_number?: string | null
          staff_cadre?: StaffCadre
          separation_status?: SeparationStatus
          separation_category?: SeparationCategory
          separation_date?: string | null
          separation_reason?: string | null
          is_archived?: boolean
          retirement_eligible_since?: string | null
          service_extended_until_65?: boolean
          service_extension_note?: string | null
          service_extension_by?: string | null
          service_extension_at?: string | null
          license_number?: string | null
          license_type?: string | null
          license_expiry_date?: string | null
          privacy_accepted_at?: string | null
          vacation_credits?: number
          sick_credits?: number
          emergency_credits?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      employee_employment_history: {
        Row: {
          id: number
          user_id: string
          event_type:
            | 'HIRED'
            | 'STATUS_CHANGE'
            | 'TRANSFER'
            | 'PROMOTION'
            | 'EXTENSION'
            | 'SEPARATION'
            | 'REACTIVATION'
          previous_employment_status: string | null
          new_employment_status: string | null
          previous_position: string | null
          new_position: string | null
          previous_facility_id: string | null
          new_facility_id: string | null
          effective_date: string
          notes: string | null
          recorded_by: string | null
          created_at: string
        }
        Insert: {
          user_id: string
          event_type:
            | 'HIRED'
            | 'STATUS_CHANGE'
            | 'TRANSFER'
            | 'PROMOTION'
            | 'EXTENSION'
            | 'SEPARATION'
            | 'REACTIVATION'
          previous_employment_status?: string | null
          new_employment_status?: string | null
          previous_position?: string | null
          new_position?: string | null
          previous_facility_id?: string | null
          new_facility_id?: string | null
          effective_date?: string
          notes?: string | null
          recorded_by?: string | null
          created_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      employee_private_details: {
        Row: {
          user_id: string
          home_address: string | null
          date_of_birth: string | null
          updated_at: string
        }
        Insert: {
          user_id: string
          home_address?: string | null
          date_of_birth?: string | null
          updated_at?: string
        }
        Update: {
          user_id?: string
          home_address?: string | null
          date_of_birth?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      facilities: {
        Row: {
          id: string
          code: string
          name: string
          facility_type: string
          authorized_slots: number
          min_duty_staff: number
          role_quotas: Json
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          name: string
          facility_type?: string
          authorized_slots?: number
          min_duty_staff?: number
          role_quotas?: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          name?: string
          facility_type?: string
          authorized_slots?: number
          min_duty_staff?: number
          role_quotas?: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      barangays: {
        Row: {
          id: string
          name: string
          municipality: string
          unit_type?: UnitType
          facility_name?: string | null
          authorized_slots?: number
          min_duty_staff?: number
          role_quotas?: Json
          is_active?: boolean
          created_at: string
        }
        Insert: {
          id?: string
          name: string
          municipality?: string
          unit_type?: UnitType
          facility_name?: string | null
          authorized_slots?: number
          min_duty_staff?: number
          role_quotas?: Json
          is_active?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          name?: string
          municipality?: string
          unit_type?: UnitType
          facility_name?: string | null
          authorized_slots?: number
          min_duty_staff?: number
          role_quotas?: Json
          is_active?: boolean
          created_at?: string
        }
        Relationships: []
      }
      employee_compensation: {
        Row: {
          user_id: string
          monthly_salary: number
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          monthly_salary: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          monthly_salary?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'employee_compensation_user_id_fkey'
            columns: ['user_id']
            isOneToOne: true
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          }
        ]
      }
      leave_applications: {
        Row: {
          id: number
          user_id: string | null
          employee_name: string | null
          leave_type: LeaveType
          other_leave_type: string | null
          start_date: string
          end_date: string
          total_days: number
          working_days: number | null
          control_number: string | null
          date_of_filing: string
          position_at_filing: string | null
          details: LeaveDetails
          commutation: CommutationType
          credits_snapshot: CreditsSnapshot | null
          recommendation: RecommendationType | null
          recommendation_reason: string | null
          approved_days_with_pay: number | null
          approved_days_without_pay: number | null
          approved_others: string | null
          disapproval_reason: string | null
          reason: string | null
          status: LeaveStatus
          dss_recommendation: string | null
          created_by_admin_id: string | null
          processed_by_admin_id: string | null
          recommended_by?: string | null
          recommended_at?: string | null
          submitted_at?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          acting_as?: string | null
          admin_remarks: string | null
          processed_at: string | null
          created_at: string
        }
        Insert: {
          id?: never
          user_id?: string | null
          employee_name?: string | null
          leave_type: LeaveType
          other_leave_type?: string | null
          start_date: string
          end_date: string
          total_days?: number
          working_days?: number | null
          control_number?: string | null
          date_of_filing?: string
          position_at_filing?: string | null
          details?: LeaveDetails
          commutation?: CommutationType
          credits_snapshot?: CreditsSnapshot | null
          recommendation?: RecommendationType | null
          recommendation_reason?: string | null
          approved_days_with_pay?: number | null
          approved_days_without_pay?: number | null
          approved_others?: string | null
          disapproval_reason?: string | null
          reason?: string | null
          status?: LeaveStatus
          dss_recommendation?: string | null
          created_by_admin_id?: string | null
          processed_by_admin_id?: string | null
          recommended_by?: string | null
          recommended_at?: string | null
          submitted_at?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          acting_as?: string | null
          admin_remarks?: string | null
          processed_at?: string | null
          created_at?: string
        }
        Update: {
          id?: never
          user_id?: string | null
          employee_name?: string | null
          leave_type?: LeaveType
          other_leave_type?: string | null
          start_date?: string
          end_date?: string
          total_days?: number
          working_days?: number | null
          control_number?: string | null
          date_of_filing?: string
          position_at_filing?: string | null
          details?: LeaveDetails
          commutation?: CommutationType
          credits_snapshot?: CreditsSnapshot | null
          recommendation?: RecommendationType | null
          recommendation_reason?: string | null
          approved_days_with_pay?: number | null
          approved_days_without_pay?: number | null
          approved_others?: string | null
          disapproval_reason?: string | null
          reason?: string | null
          status?: LeaveStatus
          dss_recommendation?: string | null
          created_by_admin_id?: string | null
          processed_by_admin_id?: string | null
          recommended_by?: string | null
          recommended_at?: string | null
          submitted_at?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          acting_as?: string | null
          admin_remarks?: string | null
          processed_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'leave_applications_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'leave_applications_created_by_admin_id_fkey'
            columns: ['created_by_admin_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'leave_applications_processed_by_admin_id_fkey'
            columns: ['processed_by_admin_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      leave_balances: {
        Row: {
          id: number
          user_id: string
          vacation_credits: number
          sick_credits: number
          emergency_credits: number
          updated_at: string
        }
        Insert: {
          id?: never
          user_id: string
          vacation_credits?: number
          sick_credits?: number
          emergency_credits?: number
          updated_at?: string
        }
        Update: {
          id?: never
          user_id?: string
          vacation_credits?: number
          sick_credits?: number
          emergency_credits?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'leave_balances_user_id_fkey'
            columns: ['user_id']
            isOneToOne: true
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      audit_logs: {
        Row: {
          id: number
          user_id: string | null
          actor_id?: string | null
          action_type: string
          table_name?: string | null
          record_id?: string | null
          operation?: string | null
          old_values?: Json | null
          new_values?: Json | null
          changed_fields?: string[] | null
          description: string
          ip_address: string | null
          created_at: string
        }
        Insert: {
          id?: never
          user_id?: string | null
          actor_id?: string | null
          action_type: string
          table_name?: string | null
          record_id?: string | null
          operation?: string | null
          old_values?: Json | null
          new_values?: Json | null
          changed_fields?: string[] | null
          description: string
          ip_address?: string | null
          created_at?: string
        }
        Update: {
          id?: never
          user_id?: string | null
          actor_id?: string | null
          action_type?: string
          table_name?: string | null
          record_id?: string | null
          operation?: string | null
          old_values?: Json | null
          new_values?: Json | null
          changed_fields?: string[] | null
          description?: string
          ip_address?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'audit_logs_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      leave_types: {
        Row: {
          code: string
          name: string
          legal_basis: string | null
          charged_to: 'VL' | 'SL' | 'NONE'
          requires_advance_filing: boolean
          min_advance_days: number
          sort_order: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          code: string
          name: string
          legal_basis?: string | null
          charged_to?: 'VL' | 'SL' | 'NONE'
          requires_advance_filing?: boolean
          min_advance_days?: number
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          code?: string
          name?: string
          legal_basis?: string | null
          charged_to?: 'VL' | 'SL' | 'NONE'
          requires_advance_filing?: boolean
          min_advance_days?: number
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      approval_delegations: {
        Row: {
          id: string
          delegator_id: string
          delegate_id: string
          start_date: string
          end_date: string
          reason: string
          created_by: string | null
          revoked_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          delegator_id: string
          delegate_id: string
          start_date: string
          end_date: string
          reason: string
          created_by?: string | null
          revoked_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          delegator_id?: string
          delegate_id?: string
          start_date?: string
          end_date?: string
          reason?: string
          created_by?: string | null
          revoked_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      approval_logs: {
        Row: {
          id: number
          application_id: number
          actor_id: string | null
          acting_as: ActingAsRole
          action: string
          remarks: string | null
          timestamp: string
        }
        Insert: {
          id?: never
          application_id: number
          actor_id?: string | null
          acting_as: ActingAsRole
          action: string
          remarks?: string | null
          timestamp?: string
        }
        Update: {
          id?: never
          application_id?: number
          actor_id?: string | null
          acting_as?: ActingAsRole
          action?: string
          remarks?: string | null
          timestamp?: string
        }
        Relationships: []
      }
      system_settings: {
        Row: {
          key: string
          value: string
          description: string | null
          updated_at: string
        }
        Insert: {
          key: string
          value: string
          description?: string | null
          updated_at?: string
        }
        Update: {
          key?: string
          value?: string
          description?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          id: number
          user_id: string
          category: 'LICENSE_EXPIRY' | 'RETIREMENT' | 'LEAVE' | 'SYSTEM'
          title: string
          message: string
          metadata: Json
          is_read: boolean
          created_at: string
        }
        Insert: {
          user_id: string
          category: 'LICENSE_EXPIRY' | 'RETIREMENT' | 'LEAVE' | 'SYSTEM'
          title: string
          message: string
          metadata?: Json
          is_read?: boolean
          created_at?: string
        }
        Update: {
          is_read?: boolean
        }
        Relationships: []
      }
      license_alert_dispatches: {
        Row: {
          id: number
          user_id: string
          license_expiry_date: string
          threshold_days: number
          notified_at: string
        }
        Insert: {
          user_id: string
          license_expiry_date: string
          threshold_days: number
          notified_at?: string
        }
        Update: Record<string, never>
        Relationships: []
      }
      mho_events: {
        Row: {
          id: number
          title: string
          description: string | null
          event_date: string
          end_date: string
          event_type: 'EVENT' | 'HOLIDAY' | 'CAMPAIGN' | 'MEETING'
          facility_id: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          title: string
          description?: string | null
          event_date: string
          end_date: string
          event_type?: 'EVENT' | 'HOLIDAY' | 'CAMPAIGN' | 'MEETING'
          facility_id?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          title?: string
          description?: string | null
          event_date?: string
          end_date?: string
          event_type?: 'EVENT' | 'HOLIDAY' | 'CAMPAIGN' | 'MEETING'
          facility_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      peak_blackout_periods: {
        Row: {
          id: number
          name: string
          start_date: string
          end_date: string
          repeats_yearly: boolean
          mode: 'warn_only' | 'hard_block'
          exempt_leave_types: string[]
          is_active: boolean
          notes: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          name: string
          start_date: string
          end_date: string
          repeats_yearly?: boolean
          mode?: 'warn_only' | 'hard_block'
          exempt_leave_types?: string[]
          is_active?: boolean
          notes?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          name?: string
          start_date?: string
          end_date?: string
          repeats_yearly?: boolean
          mode?: 'warn_only' | 'hard_block'
          exempt_leave_types?: string[]
          is_active?: boolean
          notes?: string | null
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      earliest_start_date: {
        Args: {
          p_type: string
        }
        Returns: string
      }
      count_weekdays: {
        Args: {
          p_start_date: string
          p_end_date: string
        }
        Returns: number
      }
      evaluate_leave_credits: {
        Args: {
          p_user_id: string | null
          p_leave_type: LeaveType
          p_days: number
        }
        Returns: {
          passed: boolean
          message: string
          available: number
        }[]
      }
      evaluate_schedule_conflict: {
        Args: {
          p_user_id: string | null
          p_start_date: string
          p_end_date: string
        }
        Returns: {
          passed: boolean
          warning: boolean
          message: string
        }[]
      }
      get_dss_recommendation: {
        Args: {
          p_user_id: string | null
          p_leave_type: LeaveType
          p_days: number
          p_start_date: string
          p_end_date: string
        }
        Returns: {
          recommendation: string
          reason: string
        }[]
      }
      approve_leave: {
        Args: {
          p_leave_id: number
          p_approved_days_with_pay?: number | null
          p_approved_days_without_pay?: number | null
          p_approved_others?: string | null
          p_remarks?: string | null
          p_critical_override?: boolean
        }
        Returns: Database['public']['Tables']['leave_applications']['Row']
      }
      upsert_facility_bhu: {
        Args: {
          p_id?: string | null
          p_name?: string | null
          p_municipality?: string
          p_unit_type?: UnitType
          p_facility_name?: string | null
          p_authorized_slots?: number
          p_min_duty_staff?: number
          p_role_quotas?: Json
        }
        Returns: Database['public']['Tables']['barangays']['Row']
      }
      accept_privacy_notice: {
        Args: Record<string, never>
        Returns: string
      }
      update_my_profile: {
        Args: {
          p_contact_number?: string | null
          p_home_address?: string | null
        }
        Returns: Json
      }
      admin_assign_facility: {
        Args: {
          p_user_id: string
          p_facility_id?: string | null
        }
        Returns: Database['public']['Tables']['profiles']['Row']
      }
      upsert_facility: {
        Args: {
          p_id?: string | null
          p_code?: string | null
          p_name?: string | null
          p_facility_type?: string
          p_authorized_slots?: number
          p_min_duty_staff?: number
          p_role_quotas?: Json
        }
        Returns: Database['public']['Tables']['facilities']['Row']
      }
      admin_update_employee_profile: {
        Args: {
          p_user_id: string
          p_full_name: string
          p_role: UserRole
          p_status: UserStatus
          p_position?: string | null
          p_barangay_id?: string | null
          p_supervisor_id?: string | null
          p_employment_status?: string
          p_staff_cadre?: string
          p_separation_status?: string
          p_separation_date?: string | null
          p_separation_reason?: string | null
          p_license_number?: string | null
          p_license_type?: string | null
          p_license_expiry_date?: string | null
          p_contact_number?: string | null
          p_home_address?: string | null
          p_date_of_birth?: string | null
          p_vacation_credits?: number
          p_sick_credits?: number
          p_emergency_credits?: number
          p_is_active?: boolean
        }
        Returns: Json
      }
      get_safe_personnel_directory: {
        Args: Record<string, never>
        Returns: {
          id: string
          employee_id: string | null
          full_name: string
          role: UserRole
          status: UserStatus
          position: string | null
          staff_cadre: string | null
          employment_status: string | null
          facility_id: string | null
          barangay_id: string | null
          supervisor_id: string | null
          separation_status: string | null
          is_active: boolean
          license_expiry_date: string | null
          contact_number_masked: string | null
          email_masked: string | null
        }[]
      }
      log_data_privacy_event: {
        Args: {
          p_action_type: string
          p_description: string
        }
        Returns: undefined
      }
      reject_leave: {
        Args: {
          p_leave_id: number
          p_disapproval_reason: string
          p_remarks?: string | null
        }
        Returns: Database['public']['Tables']['leave_applications']['Row']
      }
      review_user: {
        Args: {
          p_user_id: string
          p_status: UserStatus
          p_role?: UserRole | null
        }
        Returns: Database['public']['Tables']['profiles']['Row']
      }
      update_personnel_assignment: {
        Args: {
          p_user_id: string
          p_barangay_id?: string | null
          p_position?: string | null
          p_employment_status?: string | null
          p_contact_number?: string | null
        }
        Returns: Database['public']['Tables']['profiles']['Row']
      }
      validate_leave_submission_routing: {
        Args: {
          p_user_id?: string | null
        }
        Returns: {
          ok: boolean
          message: string
          routing_stage: string
          reviewer_name: string | null
        }[]
      }
      submit_draft_leave: {
        Args: {
          p_leave_id: number
        }
        Returns: Database['public']['Tables']['leave_applications']['Row']
      }
      recommend_leave: {
        Args: {
          p_leave_id: number
          p_recommendation: 'for_approval' | 'for_disapproval'
          p_reason: string
        }
        Returns: Database['public']['Tables']['leave_applications']['Row']
      }
      cancel_leave: {
        Args: {
          p_leave_id: number
          p_reason?: string | null
        }
        Returns: Database['public']['Tables']['leave_applications']['Row']
      }
      create_approval_delegation: {
        Args: {
          p_delegate_id: string
          p_start_date: string
          p_end_date: string
          p_reason: string
          p_delegator_id?: string | null
        }
        Returns: Database['public']['Tables']['approval_delegations']['Row']
      }
      revoke_approval_delegation: {
        Args: {
          p_delegation_id: string
        }
        Returns: Database['public']['Tables']['approval_delegations']['Row']
      }
      assign_employee_supervisor: {
        Args: {
          p_user_id: string
          p_supervisor_id?: string | null
        }
        Returns: Database['public']['Tables']['profiles']['Row']
      }
      generate_prc_license_alerts: {
        Args: {
          p_as_of?: string
        }
        Returns: number
      }
      run_daily_workforce_maintenance: {
        Args: Record<string, never>
        Returns: Json
      }
      get_age_on_date: {
        Args: {
          p_dob: string
          p_ref: string
        }
        Returns: number | null
      }
      record_retirement_decision: {
        Args: {
          p_user_id: string
          p_decision: 'RETIRE' | 'EXTEND_TO_65'
          p_effective_date?: string
          p_reason?: string | null
        }
        Returns: Database['public']['Tables']['profiles']['Row']
      }
      process_mandatory_retirements: {
        Args: {
          p_as_of?: string
        }
        Returns: Json
      }
      check_blackout_overlap: {
        Args: {
          p_start_date: string
          p_end_date: string
          p_leave_type: string
        }
        Returns: {
          period_id: number
          name: string
          occurrence_start: string
          occurrence_end: string
          mode: 'warn_only' | 'hard_block'
          is_exempt: boolean
        }[]
      }
      get_facility_staffing_projection: {
        Args: {
          p_user_id: string | null
          p_start_date: string
          p_end_date: string
          p_exclude_leave_id?: number | null
        }
        Returns: {
          duty_date: string
          facility_id: string | null
          facility_name: string
          staff_cadre: string
          active_total: number
          already_on_leave: number
          applicant_counts_against: number
          remaining_if_approved: number
          min_required: number
          is_critical: boolean
        }[]
      }
    }
    Enums: {
      user_role: UserRole
      user_status: UserStatus
      leave_status: LeaveStatus
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Database[Extract<keyof Database, 'public'>]

export type Tables<
  PublicTableNameOrOptions extends
    | keyof (PublicSchema['Tables'] & PublicSchema['Views'])
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof (Database[PublicTableNameOrOptions['schema']]['Tables'] &
        Database[PublicTableNameOrOptions['schema']]['Views'])
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? (Database[PublicTableNameOrOptions['schema']]['Tables'] &
      Database[PublicTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : PublicTableNameOrOptions extends keyof (PublicSchema['Tables'] &
        PublicSchema['Views'])
    ? (PublicSchema['Tables'] &
        PublicSchema['Views'])[PublicTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  PublicTableNameOrOptions extends
    | keyof PublicSchema['Tables']
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions['schema']]['Tables']
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema['Tables']
    ? PublicSchema['Tables'][PublicTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  PublicTableNameOrOptions extends
    | keyof PublicSchema['Tables']
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions['schema']]['Tables']
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema['Tables']
    ? PublicSchema['Tables'][PublicTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  PublicEnumNameOrOptions extends
    | keyof PublicSchema['Enums']
    | { schema: keyof Database },
  EnumName extends PublicEnumNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = PublicEnumNameOrOptions extends { schema: keyof Database }
  ? Database[PublicEnumNameOrOptions['schema']]['Enums'][EnumName]
  : PublicEnumNameOrOptions extends keyof PublicSchema['Enums']
    ? PublicSchema['Enums'][PublicEnumNameOrOptions]
    : never
