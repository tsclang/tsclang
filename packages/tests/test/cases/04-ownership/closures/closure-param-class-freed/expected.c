#include "runtime.h"

typedef struct { String name; } Item;

static void Item_free(Item *self);

typedef struct { tsc_env_hdr _hdr; String prefix; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
    tsc_string_release(env->prefix);
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static void _closure_1_fn(_closure_1_env *env, Item it) {
    String _tmp_0 = tsc_string_concat(env->_outer->prefix, it.name);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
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
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->prefix = STR_LIT("p:");
    tsc_env_retain(env);
    _closure_1_env *show_env = tsc_malloc(sizeof(_closure_1_env));
    *show_env = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    tsc_closure show = {.env = show_env, .fn = (void*)_closure_1_fn};
    ((void (*)(void *, Item))show.fn)(show.env, Item_new(STR_LIT("x")));
    (void)printf("live=%u\n", (unsigned)tsc_debug_live_strings());
    tsc_env_release(show_env);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
