import { NavigatorScreenParams } from '@react-navigation/native';

export type MainTabParamList = {
  Home:
    | {
        focusSosIncidentId?: string;
        sosRequestNonce?: number;
        focusRestrictedAlertId?: string;
        restrictedRequestNonce?: number;
      }
    | undefined;
  Explore:
    | {
        focusJobId?: string;
        focusJobNonce?: number;
        openPatrol?: boolean;
        patrolMode?: 'monitor' | 'create';
      }
    | undefined;
  Favorites: undefined;
  Errors: undefined;
  Shifts: undefined;
};

export type RootStackParamList = {
  Login: undefined;
  ForgotPassword: undefined;
  FirstLoginPasswordChange: { username?: string } | undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList>;
};
