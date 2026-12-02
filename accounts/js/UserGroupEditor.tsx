import {UI, type ElementOptions, type NodeAttributes} from "../../../stemjs/ui/UIBase";
import {type StoreId} from "../../../stemjs/state/State";
import {Button} from "../../../stemjs/ui/button/Button";
import {Level, Size} from "../../../stemjs/ui/Constants";
import {Ajax} from "../../../stemjs/base/Ajax";

import {UserGroup, UserGroupMember} from "./state/UserGroup";
import {UserHandle} from "./UserHandle";
import {UserInputField} from "./UsersAutocompletion";


export interface UserGroupMemberUIOptions {
    member?: UserGroupMember;
}

export class UserGroupMemberUI extends UI.Element {
    declare options: ElementOptions<UserGroupMemberUIOptions>;
    declare destroyButton: Button;

    extraNodeAttributes(attr: NodeAttributes) {
        attr.setStyle("margin-top", "5px");
    }

    getDestroyButton() {
        return <Button level={Level.DANGER} size={Size.EXTRA_SMALL} icon="minus"
                    ref="destroyButton" style={{marginRight: "5px"}}/>;
    }

    getUserHandle() {
        return <UserHandle userId={this.options.member.userId} />;
    }

    render() {
        return [
            this.getDestroyButton(),
            this.getUserHandle()
        ];
    }

    onMount() {
        this.destroyButton.addClickListener(() => Ajax.postJSON("/accounts/change_user_group/", {
            groupId: this.options.member.groupId,
            userId: this.options.member.userId,
            action: "remove"
        }).then(() => this.options.member.delete()));
    }
}


export interface UserGroupEditorOptions {
    groupId?: StoreId;
}

export class UserGroupEditor extends UI.Element {
    declare options: ElementOptions<UserGroupEditorOptions>;
    declare addUserField: UserInputField;

    getGroup() {
        return UserGroup.get(this.options.groupId);
    }

    renderUserGroupMember(member: UserGroupMember) {
        return <UserGroupMemberUI member={member} />;
    }

    render() {
        const members = this.getGroup().getMembers();
        return [
            members.map(member => this.renderUserGroupMember(member)),
            <UserInputField ref="addUserField" style={{marginTop: "10px"}}/>
        ];
    }

    onMount() {
        this.addUserField.addListener("user", (userId: StoreId) => Ajax.postJSON("/accounts/change_user_group/", {
            groupId: this.options.groupId,
            userId: userId,
            action: "add"
        }).then(() => this.addUserField.clear()));
        this.attachListener(UserGroupMember, ["create", "delete"], (userGroupMember: UserGroupMember) => {
            if (userGroupMember.groupId === this.options.groupId) {
                this.redraw();
            }
        });
    }
}
