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

static Item Item_rename(Item self, String t) {
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

int main(void) {
    TSC_INIT();
    Item a = Item_new(STR_LIT("x"));
    Item b = Item_rename(a, STR_LIT("y"));
    a = (Item){0};
    tsc_out_string(b.tag);
    tsc_out_ch('\n');
    Item_free(&b);
    Item_free(&a);
    return 0;
}
