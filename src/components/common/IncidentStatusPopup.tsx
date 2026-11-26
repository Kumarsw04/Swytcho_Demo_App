
import React from 'react';
import {
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {BlurView} from '@react-native-community/blur';

import type {
  DayStatus,
  IncidentRecord,
} from '../../data/incidentDemoData';

// -----------------------------------
// Component Props
// -----------------------------------

type Props = {
  date: Date;
  status: DayStatus;
  incidents: IncidentRecord[];
};

// -----------------------------------
// Status Colors
// -----------------------------------

const STATUS_COLORS = {
  normal: '#879782',
  resolved: '#358F4D',
  unresolved: '#D44B51',
};

// -----------------------------------
// Incident Status Popup
// -----------------------------------

export default function IncidentStatusPopup({
  date,
  status,
  incidents,
}: Props) {

  const dateText = date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  const statusText =
    status === 'unresolved'
      ? 'Unresolved Issues'
      : status === 'resolved'
        ? 'All Issues Resolved'
        : 'No Reported Incidents';

  return (
    // Outer container handles the shadow
    <View style={styles.shadowContainer}>

      {/* Rounded glass surface */}
      <View style={styles.glassPanel}>

        {/* Native background blur */}
        <BlurView
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          blurType="light"
          blurAmount={20}
          overlayColor="rgba(232, 244, 226, 0.18)"
        />

        {/* Light glass tint */}
        <View
          pointerEvents="none"
          style={styles.glassTint}
        />

        {/* Content stays above blur */}
        <View style={styles.content}>

          {/* Date Header */}
          <View style={styles.header}>

            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    STATUS_COLORS[status],
                },
              ]}
            />

            <Text style={styles.date}>
              {dateText}
            </Text>

          </View>

          {/* Day Status */}
          <Text
            style={[
              styles.status,
              {
                color: STATUS_COLORS[status],
              },
            ]}>
            {statusText}
          </Text>

          {/* Incident Information */}
          {incidents.length === 0 ? (

            <Text style={styles.message}>
              No power or equipment issues reported.
            </Text>

          ) : (

            incidents.map(incident => (

              <View
                key={incident.id}
                style={styles.incident}>

                {/* Issue Name */}
                <Text style={styles.issueTitle}>
                  {incident.title}
                </Text>

                {/* Location */}
                <Text style={styles.detail}>
                  {incident.location}
                </Text>

                {/* Reported Time */}
                <Text style={styles.detail}>
                  Reported: {incident.reportedAt}
                </Text>

                {/* Individual Issue Status */}
                {incident.status === 'resolved' ? (

                  <>
                    <Text style={styles.resolved}>
                      Resolved
                      {incident.resolvedAt
                        ? ` · ${incident.resolvedAt}`
                        : ''}
                    </Text>

                    {incident.resolution ? (
                      <Text style={styles.detail}>
                        {incident.resolution}
                      </Text>
                    ) : null}
                  </>

                ) : (

                  <Text style={styles.unresolved}>
                    Still Unresolved
                  </Text>

                )}

              </View>

            ))

          )}

        </View>
      </View>
    </View>
  );
}

// -----------------------------------
// Styles
// -----------------------------------

const styles = StyleSheet.create({

  // Outer wrapper for Android shadow
  shadowContainer: {
    width: '70%',
    maxWidth: 260,
    alignSelf: 'center',

    borderRadius: 20,
    backgroundColor: 'transparent',

    elevation: 8,

    shadowColor: '#203A20',
    shadowOffset: {
      width: 0,
      height: 6,
    },
    shadowOpacity: 0.15,
    shadowRadius: 14,
  },

  // Main rounded glass surface
  glassPanel: {
    borderRadius: 20,
    overflow: 'hidden',

    backgroundColor:
      'rgba(232, 244, 226, 0.15)',

    borderWidth: 1,
    borderColor:
      'rgba(255, 255, 255, 0.75)',
  },

  // Soft transparent tint
  glassTint: {
    ...StyleSheet.absoluteFill,

    backgroundColor:
      'rgba(245, 252, 240, 0.10)',
  },

  // Content spacing
  content: {
    paddingHorizontal: 12,
    paddingVertical: 11,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  date: {
    color: '#263D20',
    fontSize: 12,
    fontWeight: '700',
  },

  // Day status
  status: {
    marginTop: 5,
    fontSize: 11,
    fontWeight: '700',
  },

  // No incident message
  message: {
    marginTop: 8,
    fontSize: 11,
    lineHeight: 16,
    color: '#53694A',
  },

  // Individual incident section
  incident: {
    marginTop: 9,
    paddingTop: 7,

    borderTopWidth: 1,
    borderTopColor:
      'rgba(112, 139, 105, 0.23)',
  },

  issueTitle: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '700',
    color: '#263D20',
  },

  detail: {
    fontSize: 10.5,
    lineHeight: 15,
    color: '#53694A',
    marginTop: 3,
  },

  resolved: {
    fontSize: 11,
    color: '#358F4D',
    fontWeight: '700',
    marginTop: 5,
  },

  unresolved: {
    fontSize: 11,
    color: '#D44B51',
    fontWeight: '700',
    marginTop: 5,
  },

});
