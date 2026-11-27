package agent

import "testing"

func TestMergeDraft(t *testing.T) {
	base := "标题\n第一段\n第二段\n第三段\n"
	human := "标题\n人的输入\n第二段\n第三段\n"
	proposal := "标题\n第一段\n第二段\nAgent 修改\n"
	if got, e := MergeDraft(base, human, proposal); e != nil || got != "标题\n人的输入\n第二段\nAgent 修改\n" {
		t.Fatal(got, e)
	}
	if _, e := MergeDraft(base, human, "标题\n另一种改法\n第二段\n第三段\n"); e == nil {
		t.Fatal("overlap silently merged")
	}
	if got, e := MergeDraft(base, human, human); e != nil || got != human {
		t.Fatal("identical change duplicated", got, e)
	}
}
