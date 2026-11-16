import {UI, type ElementOptions, type ExtendedOptions, type UIElement, type NodeAttributes} from "../../../stemjs/ui/UIBase";
import {TabArea} from "../../../stemjs/ui/tabs/TabArea";
import {CardPanel} from "../../../stemjs/ui/CardPanel";
import {Switcher} from "../../../stemjs/ui/Switcher";
import {Theme} from "../../../stemjs/ui/style/Theme";
import {styleRule} from "../../../stemjs/decorators/Style";
import {Level} from "../../../stemjs/ui/Constants";
import {RowList} from "../../../stemjs/ui/RowList";
import {Table} from "../../../stemjs/ui/table/Table";
import {RawCheckboxInput} from "../../../stemjs/ui/input/Input";
import {Ajax} from "../../../stemjs/base/Ajax";
import {StateDependentElement} from "../../../stemjs/ui/StateDependentElement";
import {ColorGenerator} from "../../../stemjs/ui/Color";
import {MarkupRenderer} from "../../../stemjs/markup/MarkupRenderer";

import {UserHandle} from "../../../csaaccounts/js/UserHandle";
import {Questionnaire, QuestionnaireQuestion, type QuestionnaireInstance, type QuestionnaireQuestionOption, type QuestionnaireQuestionResponse} from "./state/QuestionnaireStore";
import {PieChartSVG} from "./charts/PieChart";
import {QuestionPage, QuestionnaireStyle} from "./QuestionnairePanel";
import {type StoreId} from "../../../stemjs/state/State";
import {registerStyle} from "../../../stemjs/ui/Style";


// A real option, or the "Other" stand-in the panel appends when the question allows one
type QuestionOptionChoice = QuestionnaireQuestionOption | {id: number; answer: string};

class QuestionnaireAnswersStyle extends QuestionnaireStyle {
    @styleRule
    miniInstance = {
        padding: "5px",
        border: "1px solid #eee",
        cursor: "pointer"
    };

    @styleRule
    questionnaireResponseWidget = {
        display: "inline-flex",
        height: "100%",
        width: "100%",
        overflow: "hidden",
        position: "relative"
    };

    @styleRule
    responsesLeftSideContainer = {
        height: "100%",
        overflow: "auto",
        width: "150px",
        borderRight: "1px solid #ddd"
    };

    @styleRule
    responsesRightSide = {
        display: "inline-block",
        flex: "1",
        width: "calc(100% - 150px)",
        height: "100%",
        overflow: "auto"
    };

    @styleRule
    rowList = {
        maxHeight: "200px",
        overflowY: "auto"
    };
}


export interface QuestionSummaryOptions {
    instances?: QuestionnaireInstance[];
    question?: QuestionnaireQuestion;
    widget?: QuestionnaireSummaryWidget;
}

@registerStyle(QuestionnaireAnswersStyle)
class QuestionSummary extends UI.Element {
    declare options: ElementOptions<QuestionSummaryOptions>;
    // One filter checkbox per answer option, keyed by the option it filters on
    optionFilters: Record<StoreId, RawCheckboxInput> = {};

    getInstanceResponse(instance: QuestionnaireInstance) {
        return instance.getQuestionResponse(this.options.question.id);
    }

    isOtherResponse(response: QuestionnaireQuestionResponse) {
        if (this.options.question.type === QuestionnaireQuestion.Type.SINGLE_CHOICE) {
            return (response.choiceIds || []).length === 0 && response.text;
        }
        return !!response.text;
    }

    getInstances() {
        return this.options.instances.filter(
            instance => this.getInstanceResponse(instance)
        );
    }

    buildChoiceFrequencyMap() {
        let frequencyMap = new Map();
        for (const instance of this.getInstances()) {
            const instanceResponse = this.getInstanceResponse(instance);
            for (let choiceId of instanceResponse.choiceIds || []) {
                frequencyMap.set(choiceId, (frequencyMap.get(choiceId) || 0) + 1);
            }
            if (this.isOtherResponse(instanceResponse)) {
                frequencyMap.set(0, (frequencyMap.get(0) || 0) + 1);
            }
        }
        return frequencyMap;
    }

    getQuestionOptions() {
        let options: QuestionOptionChoice[] = [...this.options.question.getOptions()];
        if (this.options.question.otherChoice) {
            options.push({id: 0, answer: "Other"});
        }
        return options;
    }

    getPieChart() {
        const frequencyMap = this.buildChoiceFrequencyMap();
        const options = this.options.question.getOptions();
        let sectorData = [];
        for (let i = 0; i < options.length; i += 1) {
            if (frequencyMap.get(options[i].id)) {
                sectorData.push({
                    size: frequencyMap.get(options[i].id),
                    color: ColorGenerator.getPersistentColor(i)
                });
            }
        }
        if (frequencyMap.get(0)) {
            sectorData.push({
                size: frequencyMap.get(0),
                color: ColorGenerator.getPersistentColor(options.length)
            });
        }
        return <PieChartSVG sectors={sectorData} />;
    }

    getColorList() {
        const frequencyMap = this.buildChoiceFrequencyMap();
        return <Table entries={this.getQuestionOptions()}
                      columns={[
                          {value: option => <MarkupRenderer value={option.answer} className={this.styleSheet.markup} />, headerName: UI.T("Choice")},
                          {value: option => frequencyMap.get(option.id) || 0, headerName: UI.T("Votes")},
                          {value: (option, index) => <div style={{height: "20px", width: "20px", backgroundColor: ColorGenerator.getPersistentColor(index)}}/>,
                           headerName: UI.T("Color")},
                          {value: (option) => <RawCheckboxInput ref={{parent: this.optionFilters, name: option.id}} />, headerName: UI.T("Filter")}
                      ]} />;
    }
    
    render() {
        const question = this.options.question;
        let content;
        if (question.type === QuestionnaireQuestion.Type.PLAIN_TEXT) {
            content = <RowList  rows={this.getInstances()}
                                className={this.styleSheet.rowList}
                                rowParser={
                                    instance => [
                                        <UserHandle userId={instance.userId} />,
                                        ": ",
                                        instance.getQuestionResponse(question.id).text
                                    ]
                                }/>;
        } else {
            content = [
                <div style={{display: "inline-block", height: "100%", width: "50%", textAlign: "center", float: "left"}}>
                    {this.getPieChart()}
                </div>,
                <div style={{display: "inline-block", height: "100%", width: "50%", float: "right"}}>
                    {this.getColorList()}
                </div>,
                <div style={{clear: "both"}} />
            ];
            const otherAnswers = this.getInstances().filter(instance => instance.getQuestionResponse(question.id).text);
            if (otherAnswers.length) {
                content.push(<h4 style={{marginRight: "10px"}}>Other answers:</h4>);
                content.push(<RowList  rows={otherAnswers}
                                       className={this.styleSheet.rowList}
                                       rowParser={
                                           instance => [
                                               <UserHandle userId={instance.userId} />,
                                               ": ",
                                               instance.getQuestionResponse(question.id).text
                                           ]
                                       }/>)
            }
        }
        return <CardPanel level={Level.PRIMARY} title={question.text} headingCentered={false}
                          style={{marginBottom: "10px", width: "80%", marginLeft: "10%"}}>
            {content}
        </CardPanel>;
    }

    onMount() {
        if (this.options.question.type !== QuestionnaireQuestion.Type.PLAIN_TEXT) {
            for (const option of this.getQuestionOptions()) {
                this.optionFilters[option.id].addChangeListener(() => {
                    let acceptableChoices = [];
                    for (const choice of this.getQuestionOptions()) {
                        if (this.optionFilters[choice.id].getValue()) {
                            acceptableChoices.push(choice.id);
                        }
                    }
                    this.options.widget.dispatch("updateFilter", this.options.question, acceptableChoices);
                });
            }
        }
    }
}


export interface QuestionnaireSummaryWidgetOptions {
    // Per question, the option ids a response must have chosen to stay in the list
    filters?: Record<StoreId, StoreId[]>;
    questionnaireId?: StoreId;
}

class QuestionnaireSummaryWidget extends UI.Element {
    declare options: ElementOptions<QuestionnaireSummaryWidgetOptions>;

    getDefaultOptions() {
        return {
            filters: {}
        };
    }

    getQuestionnaire() {
        return Questionnaire.get(this.options.questionnaireId);
    }

    respectsFilters(instance: QuestionnaireInstance) {
        const filters = this.options.filters || {};
        for (const questionId of Object.keys(filters)) {
            const response = instance.getQuestionResponse(parseInt(questionId));
            const acceptableOptions = filters[questionId];
            if (Array.isArray(acceptableOptions) && acceptableOptions.length) {
                if (!response) {
                    return false;
                }
                let respectsFilter = false;
                for (const choiceId of response.choiceIds || []) {
                    if (acceptableOptions.indexOf(choiceId) >= 0) {
                        respectsFilter = true;
                    }
                }
                if (!respectsFilter) {
                    return false;
                }
            }
        }
        return true;
    }

    getInstances() {
        return this.getQuestionnaire().getAllInstances().filter(
            instance => this.respectsFilters(instance)
        );
    }

    render() {
        const instances = this.getInstances();
        return this.getQuestionnaire().getQuestions().map(
            question => <QuestionSummary question={question} instances={instances} widget={this} />
        );
    }

    onMount() {
        this.addListener("updateFilter", (question: QuestionnaireQuestion, acceptableOptions: StoreId[]) => {
            this.options.filters[question.id] = acceptableOptions;
            this.redraw();
            this.dispatch("updateInstanceList", this.getInstances());
        });
    }
}


export interface QuestionnaireInstanceSwitcherOptions {
    // Each child is a panel for one instance, and is looked up again by that instance's id
    children?: UIElement<{instance?: QuestionnaireInstance}>[];
}

class QuestionnaireInstanceSwitcher extends Switcher {
    declare options: ExtendedOptions<Switcher, QuestionnaireInstanceSwitcherOptions>;
    // One page per instance, plus a placeholder div under 0 for "none selected"
    declare instanceMap: Map<StoreId, UIElement>;

    getDefaultOptions() {
        return Object.assign(super.getDefaultOptions(), {
            lazyRender: true
        });
    }

    constructor(options: QuestionnaireInstanceSwitcher["options"]) {
        super(options);
        this.instanceMap = new Map();
        for (const instanceUIElement of this.options.children) {
            this.instanceMap.set(instanceUIElement.options.instance.id, instanceUIElement);
        }
        if (!this.instanceMap.has(0)) {
            this.instanceMap.set(0, <div />);
        }
    }

    switchToInstance(instance: QuestionnaireInstance) {
        if (!instance) {
            this.setActive(this.instanceMap.get(0));
            return;
        }
        this.setActive(this.instanceMap.get(instance.id));
    }
}


export interface FullInstancePageOptions {
    instance?: QuestionnaireInstance;
}

class FullInstancePage extends UI.Element {
    declare options: ElementOptions<FullInstancePageOptions>;

    render() {
        return this.options.instance.getQuestionnaire().getQuestions().map(
            question => <QuestionPage question={question} instance={this.options.instance}
                                      editable={false} style={{paddingBottom: 0}}/>
        );
    }
}


export interface QuestionnaireResponsesWidgetOptions {
    instances?: QuestionnaireInstance[];
    questionnaireId?: StoreId;
}

@registerStyle(QuestionnaireAnswersStyle)
class QuestionnaireResponsesWidget extends UI.Element {
    declare options: ElementOptions<QuestionnaireResponsesWidgetOptions>;
    declare instanceSwitcher: QuestionnaireInstanceSwitcher;
    // The instance picker's entries, keyed by the instance each one switches to
    miniInstanceDivs: Record<StoreId, UIElement> = {};
    extraNodeAttributes(attr: NodeAttributes) {
        attr.addClass(this.styleSheet.questionnaireResponseWidget);
    }

    getQuestionnaire() {
        return Questionnaire.get(this.options.questionnaireId);
    }

    setOptions(options: typeof this.options) {
        super.setOptions(options);
        this.options.instances = this.options.instances || this.getQuestionnaire().getAllInstances();
    }

    switchToInstance(instance: QuestionnaireInstance) {
        this.instanceSwitcher.switchToInstance(instance);

        const allInstances = this.getInstances();
        for (const otherInstance of allInstances) {
            const obj = this.miniInstanceDivs[otherInstance.id];
            if (instance === otherInstance) {
                obj.setStyle("background-color", Theme.props.COLOR_INFO);
            } else {
                obj.setStyle("background-color", Theme.props.COLOR_BACKGROUND);
            }
        }
    }

    getInstances() {
        return this.options.instances;
    }

    render() {
        const allInstances = this.getInstances();
        const miniResponses = allInstances.map(
            instance => <div onClick={() => this.switchToInstance(instance)} ref={{parent: this.miniInstanceDivs, name: instance.id}}
                             className={this.styleSheet.miniInstance}>
                            <UserHandle disableClick userId={instance.userId}/>
                        </div>
        );
        const fullInstances = allInstances.map(
            instance => <FullInstancePage instance={instance} />
        );
        return [
            <div className={this.styleSheet.responsesLeftSideContainer}>
                {miniResponses}
            </div>,
            <QuestionnaireInstanceSwitcher ref="instanceSwitcher" className={this.styleSheet.responsesRightSide}>
                {fullInstances}
            </QuestionnaireInstanceSwitcher>
        ];
    }

    redraw() {
        super.redraw();
        this.switchToInstance(this.getInstances()[0]);
    }
}


export interface QuestionnaireAnswersPanelOptions {
    questionnaireId?: StoreId;
}

export class QuestionnaireAnswersPanel extends UI.Element {
    declare options: ElementOptions<QuestionnaireAnswersPanelOptions>;
    declare questionnaireResponses: QuestionnaireResponsesWidget;
    declare questionnaireSummary: QuestionnaireSummaryWidget;
    render() {
        return [
            <TabArea>
                <UI.Element title={UI.T("Summary")} style={{paddingTop: "10px"}}>
                    <QuestionnaireSummaryWidget questionnaireId={this.options.questionnaireId} ref="questionnaireSummary"/>
                </UI.Element>
                <UI.Element title={UI.T("Responses")}>
                    <QuestionnaireResponsesWidget questionnaireId={this.options.questionnaireId} ref="questionnaireResponses"/>
                </UI.Element>
            </TabArea>
        ];
    }

    onMount() {
        this.questionnaireSummary.addListener("updateInstanceList", (instances: QuestionnaireInstance[]) => {
            this.questionnaireResponses.updateOptions({instances});
        })
    }
}


export interface DelayedQuestionnaireAnswersPanelOptions {
    args?: string[];
    error?: {message?: string};
    loaded?: boolean;
    questionnaireId?: StoreId;
}

export class DelayedQuestionnaireAnswersPanel extends UI.Element {
    declare options: ElementOptions<DelayedQuestionnaireAnswersPanelOptions>;

    getDefaultOptions() {
        return {
            style: {
                margin: "0 10%"
            }
        };
    }

    setOptions(options: typeof this.options) {
        // this is here since this class can be used as a stand-alone page in a webapp
        // pattern of URL in mind: /questionnaire/{id}/answers/
        options.questionnaireId = options.questionnaireId || (parseInt(options.args[0]) || 0);
        super.setOptions(options);
    }

    render() {
        if (this.options.error) {
            return StateDependentElement.renderError(this.options.error);
        }
        if (!this.options.loaded) {
            return StateDependentElement.renderLoading();
        }
        return <QuestionnaireAnswersPanel questionnaireId={this.options.questionnaireId} />;
    }

    onMount() {
        Ajax.getJSON("/questionnaire_all_answers/", {
            questionnaireId: this.options.questionnaireId
        }).then(
            () => this.updateOptions({loaded: true}),
            (error) => this.updateOptions({error})
        );
    }
}
