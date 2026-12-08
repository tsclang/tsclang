#include "runtime.h"

typedef struct { String tag; } Item;

static Item Item_new(String t) {
    Item self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Item Item_pick(Item self, bool flag) {
    if (flag) {
        return self;
    }
    Item _ret_0 = Item_new(STR_LIT("z"));
    Item_free(&self);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    Item a = Item_new(STR_LIT("x"));
    Item b = Item_pick(a, false);
    a = (Item){0};
    tsc_out_string(b.tag);
    tsc_out_ch('\n');
    Item_free(&b);
    Item_free(&a);
    return 0;
}
