import * as sqliteParser from "sqlite-parser";

import { BaseNode as SPBaseNode, IdentifierNode as SPIdentifierNode } from "sqlite-parser";

import { BaseNode, LiteralNode, IdentifierNode, FunctionExpressionNode, BinaryExpressionNode, UnaryExpressionNode, CaseExpressionNode, WhenThenCaseNode, ElseCaseNode } from "./ast-model";

// Re-export 'internal' modules to being used externally
export * from './ast-model';
export * from './compiler';

// sqlite-parser no conoce "is distinct from" de PostgreSQL. Antes de parsear se reemplaza por "is not", que en
// SQLite significa lo mismo (compara tratando los nulos como un valor más), y al armar el árbol
// operadorParaPostgres (en ast-model.ts) lo vuelve a "is distinct from".
const IS_DISTINCT_FROM = /\bis\s+distinct\s+from\b/ig;

function prepareToSqliteParser(exp: string|number){
    // \b: el "not" tiene que ser una palabra, no parte de un nombre (t_diasnotr1p)
    var re=/\bnot\b\s*(\S+)\b/ig;
    var tieneNot:RegExpMatchArray|null
    // Los índices impares son literales o identificadores. Al validar NOT, conservar sus límites.
    var partes:string[] = exp.toString().split(/('(?:''|[^'])*'|"(?:""|[^"])*")/);
    var expstr:string = partes.map((parte:string, i:number) => i % 2 ? "'valor'" : parte).join("");
    while(tieneNot=re.exec(expstr)){
        var encontre = tieneNot[1].toLocaleLowerCase();
        if(encontre[0]=='(' || encontre == 'null' || encontre == 'true' || encontre == 'false'){
            // ok
        }else{
            console.log('FALLA',exp,'POR',tieneNot);
            throw new Error("expression not consider: NOT without parentheses");
        }
    }
    var paraSqlite:string = partes.map((parte:string, i:number) => i % 2 ? parte : parte
        .replace(/::text/g,'')                 // sqlite-parser no conoce los casts de PostgreSQL
        .replace(IS_DISTINCT_FROM, 'is not')   // ver IS_DISTINCT_FROM
    ).join('');
    // sqlite-parser sólo parsea sentencias completas: la expresión va como el resultado de un select
    return 'select ' + paraSqlite;
}

export function sqlite_parse(expression: string|number){
    // sqliteParser works in expressions with "select" string at begining
    try {
        return sqliteParser(prepareToSqliteParser(expression)).statement[0].result[0];;
    } catch (err){
        throw new Error('La expresion "'+expression+'" no es valida'); // sintaxis inválida para sqlite-parser
    }
}

export function parse(expression: string|number): BaseNode {
    let ast: sqliteParser.BaseNode = sqlite_parse(expression);
    return convertNode(ast);
}

export function convertNode(ast: SPBaseNode): BaseNode {
    var resultNode: BaseNode;
    // uso switch case porque en sqliteParser.d.ts solo tengo los tipos pero no comportamiento orientado a objetos
    switch (ast.type) {
        case 'literal':
            resultNode = new LiteralNode(<sqliteParser.LiteralNode>ast)
            break;
        case 'identifier':
            //sqlite-parser toma como identifier los literales "true" y "false" -> se convierten a literal
            let idAst = <SPIdentifierNode> ast;
            if (idAst.name == "true" || idAst.name == 'false'){
                resultNode = new LiteralNode({type:'literal', value:idAst.name, variant: 'boolean'})
            } else {
                resultNode = new IdentifierNode(<sqliteParser.IdentifierNode>ast)
            }
            break;
        case 'function':
            resultNode = new FunctionExpressionNode(<sqliteParser.FunctionNode>ast);
            break;
        case 'condition':
            switch ((ast as sqliteParser.ExpressionNode).variant) {
                case 'when':
                    resultNode = new WhenThenCaseNode(ast);
                    break;
                case 'else':
                    resultNode = new ElseCaseNode(ast);
                    break;
                default:
                    throw new Error("ast.expression not consider: "+(ast as sqliteParser.ExpressionNode).variant);
            }
            break;
        case 'expression':
            if((ast as sqliteParser.ExpressionNode).variant=='case'){
                resultNode = new CaseExpressionNode(ast)
                break;
            }else{
                switch ((ast as sqliteParser.ExpressionNode).format) {
                    case 'binary':
                        resultNode = new BinaryExpressionNode(<sqliteParser.BinaryExpressionNode>ast)
                        break;
                    case 'unary':
                        resultNode = new UnaryExpressionNode(<sqliteParser.UnaryExpressionNode>ast)
                        break;
                    default:
                        throw new Error("ast.expression not consider: "+ast.type);
                }
            }
            break;
        default:
            throw new Error("ast.type not consider: "+ast.type);
    }
    return resultNode;
}
