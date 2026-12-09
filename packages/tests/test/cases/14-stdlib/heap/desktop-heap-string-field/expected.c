#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Item;

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

String make(void) {
    Item *_heap_0 = (Item *)tsc_malloc(sizeof(Item));
    *_heap_0 = Item_new(STR_LIT("bolt"));
    Item *it = _heap_0;
    tsc_string_retain(it->name);
    String _ret_1 = it->name;
    if (it != NULL) { Item_free(it); tsc_free(it); }
    return _ret_1;
}

int main(void) {
    TSC_INIT();
    tsc_out_string(make());
    tsc_out_ch('\n');
    return 0;
}
