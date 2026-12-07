#include "runtime.h"

typedef struct { String name; } Item;

static void Item_free(Item *self);

static void _lambda_0_void(void *_env, Item it) {
    tsc_out_string(it.name);
    tsc_out_ch('\n');
    Item_free(&it);
}

static Item Item_new(String n) {
    Item self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

void _tsc_main(void) {
    tsc_closure show = {.env = NULL, .fn = (void*)_lambda_0_void};
    Item a = Item_new(STR_LIT("b"));
    ((void (*)(void *, Item))show.fn)(show.env, a);
    a = (Item){0};
    Item_free(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
