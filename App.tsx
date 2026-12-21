import { ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { sampleIntention, sampleTasks } from './fixtures';

export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen}>
        <StatusBar barStyle="dark-content" />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.appName}>Daily Planner</Text>
          <Text accessibilityRole="header" style={styles.title}>Today</Text>
          <Text style={styles.label}>Sample plan</Text>
          <View style={styles.list}>
            {sampleTasks.map((task) => (
              <View key={task.id} style={styles.task}>
                <Text style={styles.body}>{task.title}</Text>
                {task.optional && <Text style={styles.label}>Optional</Text>}
              </View>
            ))}
          </View>
          <View style={styles.intention}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Daily intention</Text>
            <Text style={styles.body}>{sampleIntention}</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F7F5EF' },
  content: { padding: 24, paddingTop: 36, alignSelf: 'center', width: '100%', maxWidth: 560 },
  appName: { color: '#345B49', fontSize: 16, fontWeight: '700' },
  title: { color: '#172C24', fontSize: 44, fontWeight: '700', marginTop: 14 },
  label: { color: '#455C50', fontSize: 14 },
  list: { gap: 8, marginTop: 12 },
  task: { padding: 16, gap: 4, backgroundColor: '#FFFFFF', borderRadius: 12 },
  body: { color: '#172C24', fontSize: 18, lineHeight: 26 },
  intention: { marginTop: 24, padding: 16, gap: 6, backgroundColor: '#E3EDE5', borderRadius: 12 },
  sectionTitle: { color: '#234D3B', fontSize: 16, fontWeight: '700' },
});
