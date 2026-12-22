import {createContext,useContext} from "react";
import {quotePlan} from "../config/pricing";
export const PlanContext=createContext(quotePlan("max"));
export const usePlan=()=>useContext(PlanContext);
